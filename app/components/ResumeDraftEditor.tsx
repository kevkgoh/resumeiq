import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { usePuterStore } from "~/lib/puter";
import { extractPdfPagesWithFormatting } from "~/lib/pdf2image";
import { normalizeResumeText } from "~/lib/utils";

type VerifiedRewrite = { id: string; page: number; original: string; rewrite: string; explanation: string };
type ResumeHighlight = NonNullable<Feedback['resumeHighlights']>[number];
type ResumeSection = { heading: string; content: string; formattedContent?: string; boldLines?: number[] };
type ResumeDocument = { name: string; contact: string; nameFormattedContent?: string; contactFormattedContent?: string; sections: ResumeSection[] };

const SECTION_HEADINGS = new Set([
    'summary', 'professional summary', 'profile', 'professional profile', 'objective', 'career objective',
    'experience', 'work experience', 'employment history', 'professional experience', 'education',
    'skills', 'technical skills', 'core skills', 'key skills', 'projects', 'selected projects',
    'certifications', 'licenses and certifications', 'achievements', 'awards', 'volunteer experience',
    'publications', 'languages', 'interests', 'references',
]);

const cleanHeading = (heading: string) => heading.replace(/^c\s+ertifications$/i, 'CERTIFICATIONS').trim();

const isHeading = (line: string) => {
    const normalized = normalizeResumeText(line);

    return SECTION_HEADINGS.has(normalized) || normalized === 'c ertifications'
        || (line.length < 48 && line === line.toLocaleUpperCase() && /[A-Z]/.test(line) && !/[.!?]$/.test(line));
};

const normalizeResumeDocument = (document: ResumeDocument): ResumeDocument => {
    const sections: ResumeSection[] = [];
    const extraDetails: string[] = [];
    document.sections.forEach((section) => {
        if (normalizeResumeText(section.heading) === 'resume details') {
            if (section.content.trim()) extraDetails.push(section.content.trim());
        } else {
            const lines = section.content.split(/\r?\n/).filter(Boolean);
            const formattedContent = section.formattedContent || lines.map((line, index) => {
                const text = escapeHtml(line);
                return `<p>${section.boldLines?.includes(index) ? `<strong>${text}</strong>` : text}</p>`;
            }).join('');
            sections.push({ ...section, heading: cleanHeading(section.heading), formattedContent });
        }
    });
    const contact = [document.contact.trim(), ...extraDetails].filter(Boolean).join('\n');
    return {
        ...document,
        contact,
        nameFormattedContent: document.nameFormattedContent || plainTextToRichHtml(document.name),
        contactFormattedContent: extraDetails.length ? plainTextToRichHtml(contact) : document.contactFormattedContent || plainTextToRichHtml(contact),
        sections,
    };
};

const formatExtractedLines = (lines: string[]) => {
    const output: string[] = [];
    let bullets: string[] = [];
    const flushBullets = () => {
        if (bullets.length) output.push(`<ul>${bullets.map((line) => `<li>${line.replace(/^[•▪●◦‣\-–—*]\s*/, '')}</li>`).join('')}</ul>`);
        bullets = [];
    };
    lines.forEach((line) => {
        if (/^[•▪●◦‣\-–—*]\s*/.test(line.replace(/<[^>]*>/g, ''))) bullets.push(line);
        else {
            flushBullets();
            output.push(`<p>${line}</p>`);
        }
    });
    flushBullets();
    return output.join('');
};

const createResumeDocument = (pages: string[], formattedPages: string[][] = []): ResumeDocument => {
    const lines = pages.join('\n').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (!lines.length) return { name: 'Resume', contact: '', sections: [] };
    const name = lines[0].replace(/^[•▪●\-\s]+/, '').trim() || 'Resume';
    const formattedLines = formattedPages.flat().filter(Boolean);
    let contact = '';
    let firstContentIndex = 1;
    if (lines[1] && (/@|\+?\d[\d ().-]{6,}|linkedin\.com|github\.com|https?:\/\//i.test(lines[1]))) {
        contact = lines[1];
        firstContentIndex = 2;
    }
    const sections: ResumeSection[] = [];
    let current: ResumeSection = { heading: 'Resume details', content: '' };
    let currentFormattedLines: string[] = [];
    const pushCurrent = () => {
        if (!current.content.trim()) return;
        current.formattedContent = formatExtractedLines(currentFormattedLines);
        sections.push(current);
        currentFormattedLines = [];
    };
    for (const [lineIndex, line] of lines.slice(firstContentIndex).entries()) {
        const sourceLineIndex = lineIndex + firstContentIndex;
        if (isHeading(line)) {
            pushCurrent();
            current = { heading: line.replace(/:$/, ''), content: '' };
        } else {
            current.content += `${current.content ? '\n' : ''}${line}`;
            currentFormattedLines.push(formattedLines[sourceLineIndex] || escapeHtml(line));
        }
    }
    pushCurrent();
    return normalizeResumeDocument({
        name,
        contact,
        nameFormattedContent: formattedLines[0] ? `<p>${formattedLines[0]}</p>` : undefined,
        contactFormattedContent: contact && formattedLines[1] ? `<p>${formattedLines[1]}</p>` : undefined,
        sections,
    });
};

const tokenize = (value: string) => {
    const tokens: { value: string; start: number; end: number }[] = [];
    const pattern = /[\p{L}\p{N}]+/gu;
    for (const match of value.matchAll(pattern)) {
        const raw = match[0];
        tokens.push({ value: normalizeResumeText(raw), start: match.index!, end: match.index! + raw.length });
    }
    return tokens;
};

const replaceExcerpt = (content: string, excerpt: string, replacement: string) => {
    const exactIndex = content.indexOf(excerpt);
    if (exactIndex >= 0) return `${content.slice(0, exactIndex)}${replacement}${content.slice(exactIndex + excerpt.length)}`;
    const sourceTokens = tokenize(content);
    const targetTokens = tokenize(excerpt).map((token) => token.value);
    if (!targetTokens.length) return content;
    for (let index = 0; index <= sourceTokens.length - targetTokens.length; index += 1) {
        if (targetTokens.every((token, offset) => sourceTokens[index + offset].value === token)) {
            const start = sourceTokens[index].start;
            const end = sourceTokens[index + targetTokens.length - 1].end;
            return `${content.slice(0, start)}${replacement}${content.slice(end)}`;
        }
    }
    return content;
};

const isBulletLine = (line: string) => /^[•▪●◦‣\-–—*]\s*/.test(line);

const renderSectionContent = (content: string, boldLines: number[] = []) => {
    const output: string[] = [];
    let bullets: string[] = [];
    const flushBullets = () => {
        if (bullets.length) output.push(`<ul>${bullets.join('')}</ul>`);
        bullets = [];
    };
    const lines = content.split(/\r?\n/).filter(Boolean);
    lines.forEach((line, index) => {
        const text = escapeHtml(line.replace(/^[•▪●◦‣\-–—*]\s*/, ''));
        const formatted = boldLines.includes(index) ? `<strong>${text}</strong>` : text;
        if (isBulletLine(line)) {
            bullets.push(`<li>${formatted}</li>`);
        } else {
            flushBullets();
            output.push(`<p>${formatted}</p>`);
        }
    });
    flushBullets();
    return output.join('');
};

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]!));

const sanitizeRichHtml = (html: string) => {
    const parsed = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
    const root = parsed.body.firstElementChild;
    if (!root) return '';
    const allowed = new Set(['P', 'DIV', 'BR', 'STRONG', 'B', 'EM', 'I', 'U', 'UL', 'OL', 'LI', 'A', 'SPAN']);
    const serialize = (node: Node): string => {
        if (node.nodeType === Node.TEXT_NODE) return escapeHtml(node.textContent || '');
        if (!(node instanceof HTMLElement)) return '';
        if (node.tagName === 'SCRIPT' || node.tagName === 'STYLE') return '';
        const children = Array.from(node.childNodes).map(serialize).join('');
        if (!allowed.has(node.tagName)) return children;
        if (node.tagName === 'A') {
            const href = node.getAttribute('href')?.trim() || '';
            return /^(https?:\/\/|mailto:|tel:)/i.test(href)
                ? `<a href="${escapeHtml(href)}">${children}</a>`
                : children;
        }
        if (node.tagName === 'SPAN') {
            const dateSide = node.getAttribute('data-date-left') === 'true' ? 'left'
                : node.getAttribute('data-date-right') === 'true' ? 'right' : '';
            return dateSide ? `<span data-date-${dateSide}="true">${children}</span>` : children;
        }
        const tag = node.tagName === 'DIV' ? 'p' : node.tagName.toLowerCase();
        if (node.tagName === 'BR') return '<br>';
        const requestedAlignment = node.style.textAlign || node.getAttribute('align') || '';
        const alignment = ['left', 'center', 'right', 'justify'].includes(requestedAlignment) ? requestedAlignment : '';
        const isDateLine = ['P', 'DIV'].includes(node.tagName) && !!node.querySelector('[data-date-right="true"]');
        const styles = [
            alignment && ['P', 'DIV'].includes(node.tagName) ? `text-align:${alignment}` : '',
            isDateLine ? 'display:flex;justify-content:space-between;gap:8px' : '',
        ].filter(Boolean).join(';');
        const styleAttribute = styles ? ` style="${styles}"` : '';
        const dateLineAttribute = isDateLine ? ' data-date-layout="split" class="resume-date-line"' : '';
        return `<${tag}${styleAttribute}${dateLineAttribute}>${children}</${tag}>`;
    };
    return Array.from(root.childNodes).map(serialize).join('');
};

const richHtmlToText = (html: string) => {
    const parsed = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
    const root = parsed.body.firstElementChild;
    if (!root) return '';
    const lines: string[] = [];
    const collectInline = (node: Node): string => {
        if (node.nodeType === Node.TEXT_NODE) return node.textContent || '';
        if (node instanceof HTMLElement && node.tagName === 'BR') return '\n';
        return Array.from(node.childNodes).map(collectInline).join('');
    };
    Array.from(root.children).forEach((element) => {
        if (element.tagName === 'UL' || element.tagName === 'OL') {
            Array.from(element.children).forEach((item) => lines.push(`• ${collectInline(item).trim()}`));
        } else if (element.tagName === 'LI') lines.push(`• ${collectInline(element).trim()}`);
        else lines.push(collectInline(element).trim());
    });
    if (!lines.length && root.textContent?.trim()) return root.textContent.trim();
    return lines.filter(Boolean).join('\n');
};

const plainTextToRichHtml = (text: string) => text.split(/\r?\n/).filter(Boolean)
    .map((line) => `<p>${escapeHtml(line)}</p>`).join('');

const replaceRichText = (html: string, excerpt: string, replacement: string, fallbackText: string) => {
    const parsed = new DOMParser().parseFromString(`<div>${sanitizeRichHtml(html)}</div>`, 'text/html');
    const root = parsed.body.firstElementChild;
    if (root) {
        const walker = parsed.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const nodes: Text[] = [];
        while (walker.nextNode()) nodes.push(walker.currentNode as Text);
        const matchingNode = nodes.find((node) => (node.textContent || '').includes(excerpt));
        if (matchingNode) {
            matchingNode.textContent = (matchingNode.textContent || '').replace(excerpt, replacement);
            return sanitizeRichHtml(root.innerHTML);
        }
    }
    return plainTextToRichHtml(fallbackText);
};

const RichTextSectionEditor = ({
    id,
    value,
    onChange,
    compact = false,
    allowDateAlignment = false,
}: {
    id: string;
    value: string;
    onChange: (html: string, text: string) => void;
    compact?: boolean;
    allowDateAlignment?: boolean;
}) => {
    const editorRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const editor = editorRef.current;
        if (editor && document.activeElement !== editor && editor.innerHTML !== value) editor.innerHTML = value;
    }, [value]);

    const sync = () => {
        const html = sanitizeRichHtml(editorRef.current?.innerHTML || '');
        onChange(html, richHtmlToText(html));
    };
    const alignDateRight = () => {
        const editor = editorRef.current;
        const selection = window.getSelection();
        if (!editor || !selection?.rangeCount || !selection.toString().trim()) {
            window.alert('Select the date text first, then choose “Date right”.');
            return;
        }
        const range = selection.getRangeAt(0);
        const startElement = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
        const endElement = range.endContainer instanceof Element ? range.endContainer : range.endContainer.parentElement;
        const startBlock = startElement?.closest('p, div, li');
        const endBlock = endElement?.closest('p, div, li');
        if (!startBlock || startBlock !== endBlock || !editor.contains(startBlock)) {
            window.alert('Select a date within a single line.');
            return;
        }
        // ContentEditable can leave a trailing <br>, non-breaking space, or
        // zero-width character after the visible text. Those should not make
        // a date appear to be somewhere in the middle of the line.
        const afterSelection = range.cloneRange();
        afterSelection.selectNodeContents(startBlock);
        afterSelection.setStart(range.endContainer, range.endOffset);
        const trailingText = afterSelection.toString().replace(/[\s\u200B-\u200D\uFEFF]/g, '');
        if (trailingText) {
            window.alert('Select the date at the end of the line so it can be aligned to the right.');
            return;
        }
        const beforeSelection = range.cloneRange();
        beforeSelection.setStart(startBlock, 0);
        beforeSelection.setEnd(range.startContainer, range.startOffset);
        const left = editor.ownerDocument.createElement('span');
        left.setAttribute('data-date-left', 'true');
        left.append(beforeSelection.cloneContents());
        const date = editor.ownerDocument.createElement('span');
        date.setAttribute('data-date-right', 'true');
        const boldDate = editor.ownerDocument.createElement('strong');
        boldDate.append(range.cloneContents());
        date.append(boldDate);
        startBlock.replaceChildren(left, date);
        sync();
    };

    const applyFormat = (format: 'bold' | 'italic' | 'underline' | 'left' | 'center' | 'right' | 'link' | 'dateRight') => (event: ReactMouseEvent<HTMLButtonElement>) => {
        event.preventDefault();
        editorRef.current?.focus();
        if (format === 'dateRight') {
            alignDateRight();
            return;
        }
        if (format === 'link') {
            const url = window.prompt('Enter a link (https://, mailto:, or tel:):')?.trim();
            if (url && /^(https?:\/\/|mailto:|tel:)/i.test(url)) document.execCommand('createLink', false, url);
            else if (url) window.alert('Use a web link, email link, or phone link.');
        } else {
            const command = format === 'left' ? 'justifyLeft'
                : format === 'center' ? 'justifyCenter'
                    : format === 'right' ? 'justifyRight' : format;
            document.execCommand(command, false);
        }
        sync();
    };

    return <div className="mt-1 overflow-hidden rounded-lg border border-gray-300 bg-white">
        <div className="flex flex-wrap gap-1 border-b border-gray-200 bg-gray-50 p-1.5">
            <button type="button" aria-label="Bold selected text" title="Bold" onMouseDown={applyFormat('bold')} className="min-w-8 rounded border border-gray-300 px-2 py-1 text-sm font-bold hover:bg-white">B</button>
            <button type="button" aria-label="Italic selected text" title="Italic" onMouseDown={applyFormat('italic')} className="min-w-8 rounded border border-gray-300 px-2 py-1 text-sm italic hover:bg-white">I</button>
            <button type="button" aria-label="Underline selected text" title="Underline" onMouseDown={applyFormat('underline')} className="min-w-8 rounded border border-gray-300 px-2 py-1 text-sm underline hover:bg-white">U</button>
            <button type="button" aria-label="Link selected text" title="Link" onMouseDown={applyFormat('link')} className="rounded border border-gray-300 px-2 py-1 text-sm text-indigo-700 hover:bg-white">Link</button>
            <span className="mx-1 self-center border-l border-gray-300" aria-hidden="true" />
            <button type="button" aria-label="Align left" title="Align left" onMouseDown={applyFormat('left')} className="min-w-8 rounded border border-gray-300 px-2 py-1 text-sm hover:bg-white">L</button>
            <button type="button" aria-label="Align center" title="Align center" onMouseDown={applyFormat('center')} className="min-w-8 rounded border border-gray-300 px-2 py-1 text-sm text-center hover:bg-white">C</button>
            <button type="button" aria-label="Align right" title="Align right" onMouseDown={applyFormat('right')} className="min-w-8 rounded border border-gray-300 px-2 py-1 text-sm text-right hover:bg-white">R</button>
            {allowDateAlignment && <button type="button" aria-label="Align selected date to the right" title="Select a date at the end of a line, then align it right" onMouseDown={applyFormat('dateRight')} className="rounded border border-gray-300 px-2 py-1 text-xs hover:bg-white">Date →</button>}
            <span className="self-center pl-1 text-xs text-gray-500">Select text to format; paragraph alignment applies to the whole line</span>
        </div>
        <div
            id={id}
            ref={editorRef}
            contentEditable
            suppressContentEditableWarning
            role="textbox"
            aria-multiline="true"
            onInput={sync}
            onBlur={sync}
            className={`${compact ? 'min-h-8' : 'min-h-28'} whitespace-pre-wrap p-3 text-sm font-normal leading-relaxed outline-none [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5`}
        />
    </div>;
};

const escapeXml = (value: string) => value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
}[character]!));

const crc32 = (bytes: Uint8Array) => {
    let crc = 0xffffffff;
    for (const byte of bytes) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
};

const richHtmlToDocxParagraphs = (html: string, links: Map<string, string>, paragraphStyle?: string) => {
    const parsed = new DOMParser().parseFromString(`<div>${sanitizeRichHtml(html)}</div>`, 'text/html');
    const root = parsed.body.firstElementChild;
    if (!root) return '';
    const runsFor = (node: Node, bold = false, italic = false, underline = false): string => {
        if (node.nodeType === Node.TEXT_NODE) {
            const text = node.textContent || '';
            if (!text) return '';
            const properties = `${bold ? '<w:b/>' : ''}${italic ? '<w:i/>' : ''}${underline ? '<w:u w:val="single"/>' : ''}`;
            return `<w:r>${properties ? `<w:rPr>${properties}</w:rPr>` : ''}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
        }
        if (!(node instanceof HTMLElement)) return '';
        if (node.tagName === 'BR') return '<w:r><w:br/></w:r>';
        if (node.tagName === 'A') {
            const href = node.getAttribute('href') || '';
            let relationshipId = links.get(href);
            if (!relationshipId) {
                relationshipId = `rIdLink${links.size + 1}`;
                links.set(href, relationshipId);
            }
            const linkedRuns = Array.from(node.childNodes).map((child) => runsFor(child, bold, italic, true)).join('');
            return `<w:hyperlink r:id="${relationshipId}" w:history="1">${linkedRuns}</w:hyperlink>`;
        }
        const nextBold = bold || node.tagName === 'B' || node.tagName === 'STRONG';
        const nextItalic = italic || node.tagName === 'I' || node.tagName === 'EM';
        const nextUnderline = underline || node.tagName === 'U';
        return Array.from(node.childNodes).map((child) => runsFor(child, nextBold, nextItalic, nextUnderline)).join('');
    };
    const paragraph = (node: Node, prefix = '') => {
        const element = node instanceof HTMLElement ? node : null;
        const leftDate = element?.querySelector(':scope > [data-date-left="true"]');
        const rightDate = element?.querySelector(':scope > [data-date-right="true"]');
        const isSplitDate = element?.getAttribute('data-date-layout') === 'split' && leftDate && rightDate;
        const dateRuns = isSplitDate
            ? `${runsFor(leftDate)}<w:r><w:tab/></w:r>${runsFor(rightDate)}`
            : runsFor(node);
        const runs = `${prefix ? runsFor(parsed.createTextNode(prefix)) : ''}${dateRuns}`;
        const requestedAlignment = element?.style.textAlign || element?.getAttribute('align') || '';
        const alignment = requestedAlignment === 'justify' ? 'both' : ['left', 'center', 'right'].includes(requestedAlignment) ? requestedAlignment : '';
        const paragraphProperties = `${paragraphStyle ? `<w:pStyle w:val="${paragraphStyle}"/>` : ''}${alignment ? `<w:jc w:val="${alignment}"/>` : ''}${isSplitDate ? '<w:tabs><w:tab w:val="right" w:pos="10106"/></w:tabs>' : ''}`;
        return runs ? `<w:p>${paragraphProperties ? `<w:pPr>${paragraphProperties}</w:pPr>` : ''}${runs}</w:p>` : '';
    };
    return Array.from(root.childNodes).map((node) => {
        if (node instanceof HTMLElement && (node.tagName === 'UL' || node.tagName === 'OL')) {
            return Array.from(node.children).map((item) => paragraph(item, '• ')).join('');
        }
        return paragraph(node);
    }).join('');
};

const createDocx = (resume: ResumeDocument) => {
    const links = new Map<string, string>();
    const title = richHtmlToDocxParagraphs(resume.nameFormattedContent || plainTextToRichHtml(resume.name || 'Resume'), links, 'Title');
    const contact = richHtmlToDocxParagraphs(resume.contactFormattedContent || plainTextToRichHtml(resume.contact), links, 'Subtitle');
    const sections = resume.sections.map((section) => {
        const html = section.formattedContent || plainTextToRichHtml(section.content);
        const body = richHtmlToDocxParagraphs(html, links);
        return `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>${escapeXml(section.heading)}</w:t></w:r></w:p>${body}`;
    }).join('\n');
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>
${title}${resume.contact ? contact : ''}
${sections}
<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="900" w:right="900" w:bottom="900" w:left="900" w:header="450" w:footer="450" w:gutter="0"/></w:sectPr>
</w:body></w:document>`;
    const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="21"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:before="0" w:after="0" w:line="260" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="0" w:line="260" w:lineRule="auto"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:pPr><w:spacing w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="42"/><w:color w:val="111827"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:sz w:val="18"/><w:color w:val="4B5563"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="220" w:after="80"/><w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="CBD5E1"/></w:pBdr></w:pPr><w:rPr><w:b/><w:sz w:val="23"/><w:color w:val="334155"/></w:rPr></w:style>
</w:styles>`;
    const files = [
        { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>' },
        { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
        { name: 'word/document.xml', data: xml },
        { name: 'word/_rels/document.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${[...links.entries()].map(([href, relationshipId]) => `<Relationship Id="${relationshipId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(href)}" TargetMode="External"/>`).join('')}</Relationships>` },
        { name: 'word/styles.xml', data: styles },
    ].map((file) => ({ ...file, nameBytes: new TextEncoder().encode(file.name), bytes: new TextEncoder().encode(file.data) }));
    const localParts: Uint8Array[] = [];
    const centralParts: Uint8Array[] = [];
    let localOffset = 0;
    const writeHeader = (length: number, fill: (view: DataView) => void) => {
        const bytes = new Uint8Array(length);
        fill(new DataView(bytes.buffer));
        return bytes;
    };
    for (const file of files) {
        const checksum = crc32(file.bytes);
        const localHeader = writeHeader(30, (view) => {
            view.setUint32(0, 0x04034b50, true); view.setUint16(4, 20, true); view.setUint16(6, 0, true); view.setUint16(8, 0, true);
            view.setUint16(10, 0, true); view.setUint16(12, 0, true); view.setUint32(14, checksum, true); view.setUint32(18, file.bytes.length, true);
            view.setUint32(22, file.bytes.length, true); view.setUint16(26, file.nameBytes.length, true); view.setUint16(28, 0, true);
        });
        localParts.push(localHeader, file.nameBytes, file.bytes);
        const centralHeader = writeHeader(46, (view) => {
            view.setUint32(0, 0x02014b50, true); view.setUint16(4, 20, true); view.setUint16(6, 20, true); view.setUint16(8, 0, true);
            view.setUint16(10, 0, true); view.setUint16(12, 0, true); view.setUint16(14, 0, true); view.setUint32(16, checksum, true);
            view.setUint32(20, file.bytes.length, true); view.setUint32(24, file.bytes.length, true); view.setUint16(28, file.nameBytes.length, true);
            view.setUint16(30, 0, true); view.setUint16(32, 0, true); view.setUint16(34, 0, true); view.setUint16(36, 0, true);
            view.setUint32(38, 0, true); view.setUint32(42, localOffset, true);
        });
        centralParts.push(centralHeader, file.nameBytes);
        localOffset += localHeader.length + file.nameBytes.length + file.bytes.length;
    }
    const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
    const end = writeHeader(22, (view) => {
        view.setUint32(0, 0x06054b50, true); view.setUint16(4, 0, true); view.setUint16(6, 0, true);
        view.setUint16(8, files.length, true); view.setUint16(10, files.length, true); view.setUint32(12, centralSize, true);
        view.setUint32(16, localOffset, true); view.setUint16(20, 0, true);
    });
    return new Blob([...localParts, ...centralParts, end], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
};

const ResumeDraftEditor = ({
    resume,
    appliedRewrites,
    onAppliedRewritesChange,
    activeRewriteId,
    onSelectRewrite,
    highlights,
    matchedHighlightIds,
    activeHighlightId,
    onSelectHighlight,
}: {
    resume: Resume;
    appliedRewrites: AppliedResumeRewrite[];
    onAppliedRewritesChange: (edits: AppliedResumeRewrite[]) => void;
    activeRewriteId: string | null;
    onSelectRewrite: (id: string | null) => void;
    highlights: ResumeHighlight[];
    matchedHighlightIds: string[];
    activeHighlightId: string | null;
    onSelectHighlight: (id: string) => void;
}) => {
    const { fs, kv } = usePuterStore();
    const [verifiedRewrites, setVerifiedRewrites] = useState<VerifiedRewrite[]>([]);
    const [rewriteTexts, setRewriteTexts] = useState<Record<string, string>>({});
    const [sourcePages, setSourcePages] = useState<string[]>(resume.resumeText || []);
    const [documentDraft, setDocumentDraft] = useState<ResumeDocument>(() => createResumeDocument(resume.resumeText || []));
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [status, setStatus] = useState('');

    useEffect(() => {
        let active = true;
        const loadSource = async () => {
            setLoading(true);
            setError('');
            try {
                let pages = resume.resumeText;
                if (!pages?.some((page) => page.trim())) {
                    const pdfBlob = await fs.read(resume.resumePath);
                    if (!pdfBlob) throw new Error('The original PDF is unavailable in Puter storage.');
                    pages = (await extractPdfPagesWithFormatting(new File([pdfBlob], 'resume.pdf', { type: 'application/pdf' }))).pages;
                }
                if (!pages?.some((page) => page.trim())) throw new Error('This PDF has no selectable text, so its contents cannot be edited. Scanned resumes need OCR first.');
                if (!active) return;
                let formattedPages: string[][] = [];
                if (!resume.resumeDocument) {
                    const pdfBlob = await fs.read(resume.resumePath);
                    if (pdfBlob) {
                        const extracted = await extractPdfPagesWithFormatting(new File([pdfBlob], 'resume.pdf', { type: 'application/pdf' }));
                        formattedPages = extracted.formattedPages;
                    }
                }
                if (!active) return;
                const document = normalizeResumeDocument(resume.resumeDocument || createResumeDocument(pages, formattedPages));
                const verified = (resume.feedback.bulletRewrites || []).flatMap((rewrite, index) => {
                    const normalizedOriginal = normalizeResumeText(rewrite.original || '');
                    const pageIndex = pages!.findIndex((page) => normalizeResumeText(page).includes(normalizedOriginal));
                    if (!normalizedOriginal || pageIndex < 0) return [];
                    return [{
                        id: rewrite.id || `rewrite-${index}`,
                        page: pageIndex + 1,
                        original: rewrite.original.trim(),
                        rewrite: rewrite.rewrite,
                        explanation: rewrite.explanation,
                    }];
                });
                highlights.forEach((highlight) => {
                    const linked = verified.some((rewrite) => rewrite.id === highlight.rewriteId
                        || normalizeResumeText(rewrite.original) === normalizeResumeText(highlight.excerpt));
                    if (linked || !highlight.exampleRewrite?.trim()) return;
                    const normalizedOriginal = normalizeResumeText(highlight.excerpt);
                    const pageIndex = pages!.findIndex((page) => normalizeResumeText(page).includes(normalizedOriginal));
                    if (!normalizedOriginal || pageIndex < 0) return;
                    verified.push({
                        id: highlight.rewriteId || `rewrite-${verified.length}`,
                        page: pageIndex + 1,
                        original: highlight.excerpt,
                        rewrite: highlight.exampleRewrite,
                        explanation: highlight.suggestedChange || highlight.reason,
                    });
                });
                setSourcePages(pages || []);
                setDocumentDraft(document);
                setVerifiedRewrites(verified);
                setRewriteTexts(Object.fromEntries(verified.map((item) => [item.id, item.rewrite])));
            } catch (loadError) {
                if (active) setError(loadError instanceof Error ? loadError.message : 'Could not prepare the resume edits.');
            } finally {
                if (active) setLoading(false);
            }
        };
        void loadSource();
        return () => { active = false; };
    }, [resume, fs, highlights]);

    const previewDocument = documentDraft;

    const updateRewrite = (rewrite: VerifiedRewrite) => {
        const replacement = rewriteTexts[rewrite.id]?.trim();
        if (!replacement) {
            setError('Enter a replacement before applying this change.');
            return;
        }
        const edit: AppliedResumeRewrite = { id: rewrite.id, page: rewrite.page, original: rewrite.original, replacement };
        const previous = appliedRewrites.find((item) => item.id === rewrite.id);
        setDocumentDraft((current) => {
            const sections = current.sections.map((section) => ({ ...section }));
            for (const section of sections) {
                const oldText = previous?.replacement || rewrite.original;
                const next = replaceExcerpt(section.content, oldText, replacement);
                if (next !== section.content) {
                    section.content = next;
                    section.formattedContent = replaceRichText(section.formattedContent || plainTextToRichHtml(section.content), oldText, replacement, next);
                    break;
                }
            }
            return { ...current, sections };
        });
        onAppliedRewritesChange([...appliedRewrites.filter((item) => item.id !== edit.id), edit]);
        onSelectRewrite(rewrite.id);
        setError('');
        setStatus('Change applied to the new resume preview.');
    };

    const removeRewrite = (id: string) => {
        const edit = appliedRewrites.find((item) => item.id === id);
        if (edit) {
            setDocumentDraft((current) => {
                const sections = current.sections.map((section) => ({ ...section }));
                for (const section of sections) {
                    const next = replaceExcerpt(section.content, edit.replacement, edit.original);
                    if (next !== section.content) {
                        section.formattedContent = replaceRichText(section.formattedContent || plainTextToRichHtml(section.content), edit.replacement, edit.original, next);
                        section.content = next;
                        break;
                    }
                }
                return { ...current, sections };
            });
        }
        onAppliedRewritesChange(appliedRewrites.filter((item) => item.id !== id));
        setStatus('Original wording restored in the new resume preview.');
    };

    const updateSection = (index: number, formattedContent: string, content: string) => {
        setDocumentDraft((current) => ({
            ...current,
            sections: current.sections.map((section, sectionIndex) => sectionIndex === index
                ? { ...section, content, formattedContent }
                : section),
        }));
    };

    const saveChanges = async () => {
        setSaving(true);
        setError('');
        try {
            const result = await kv.set(`resume:${resume.id}`, JSON.stringify({
                ...resume,
                resumeText: sourcePages,
                resumeDocument: documentDraft,
                appliedRewrites,
            }));
            if (!result) throw new Error('Could not save these changes. Please try again.');
            setStatus('Resume edits saved.');
            return true;
        } catch (saveError) {
            setError(saveError instanceof Error ? saveError.message : 'Could not save these changes.');
            return false;
        } finally {
            setSaving(false);
        }
    };

    const exportPdf = async () => {
        const printWindow = window.open('', '_blank');
        if (!printWindow) {
            setError('Your browser blocked the export window. Allow pop-ups for this site and try again.');
            return;
        }
        const saved = await saveChanges();
        if (!saved) {
            printWindow.close();
            return;
        }
        const document = printWindow.document;
        document.title = `${previewDocument.name || 'Resume'} - Updated resume`;
        const style = document.createElement('style');
        style.textContent = `
            @page { size: A4; margin: 10mm; }
            * { box-sizing: border-box; }
            html, body { margin: 0; padding: 0; }
            body { color: #1f2937; font: 9.5pt/1.28 Arial, Helvetica, sans-serif; }
            .toolbar { padding: 10px; background: #eef2ff; color: #3730a3; font: 13px Arial, sans-serif; text-align: center; }
            .resume-page { width: 190mm; height: 277mm; margin: 0 auto; overflow: hidden; background: white; }
            .resume-content { width: 100%; transform-origin: top left; }
            header { border-bottom: 2px solid #334155; padding-bottom: 7px; margin-bottom: 11px; }
            h1 { margin: 0; color: #111827; font-size: 20pt; line-height: 1.1; }
            h1 p, .contact p { margin: 0; }
            .contact { margin-top: 4px; color: #4b5563; font-size: 8.5pt; white-space: pre-line; }
            a { color: #1d4ed8; text-decoration: underline; }
            section { margin: 0 0 7px; }
            .resume-date-line { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
            .resume-date-line [data-date-right] { margin-left: auto; text-align: right; white-space: nowrap; }
            h2 { margin: 0 0 3px; padding-bottom: 2px; border-bottom: 1px solid #cbd5e1; color: #334155; font-size: 10pt; letter-spacing: .05em; text-transform: uppercase; }
            p { margin: 0; white-space: pre-wrap; }
            ul { margin: 0; padding-left: 16px; }
            li { margin: 0; }
            @media screen { body { min-height: 100vh; padding: 12px 0; background: #e5e7eb; } .resume-page { min-height: 277mm; box-shadow: 0 2px 12px #0002; } }
            @media print { .toolbar { display: none; } .resume-page { margin: 0; } }
        `;
        document.head.append(style);
        const toolbar = document.createElement('div');
        toolbar.className = 'toolbar';
        toolbar.textContent = 'Your resume has been fitted to one A4 page. Choose “Save as PDF” in the print dialog.';
        const header = document.createElement('header');
        const name = document.createElement('h1');
        name.innerHTML = sanitizeRichHtml(previewDocument.nameFormattedContent || plainTextToRichHtml(previewDocument.name || 'Resume'));
        header.append(name);
        if (previewDocument.contact.trim()) {
            const contact = document.createElement('div');
            contact.className = 'contact';
            contact.innerHTML = sanitizeRichHtml(previewDocument.contactFormattedContent || plainTextToRichHtml(previewDocument.contact));
            header.append(contact);
        }
        const sections = previewDocument.sections.map((section) => {
            const element = document.createElement('section');
            const heading = document.createElement('h2');
            heading.textContent = section.heading;
            element.append(heading);
            const content = document.createElement('div');
            content.innerHTML = section.formattedContent
                ? sanitizeRichHtml(section.formattedContent)
                : renderSectionContent(section.content, section.boldLines);
            element.append(content);
            return element;
        });
        const page = document.createElement('main');
        page.className = 'resume-page';
        const content = document.createElement('div');
        content.className = 'resume-content';
        content.append(header, ...sections);
        page.append(content);
        document.body.replaceChildren(toolbar, page);
        document.close();
        window.setTimeout(() => printWindow.requestAnimationFrame(() => {
            const availableHeight = 277 * 96 / 25.4;
            let scale = 1;
            for (let attempt = 0; attempt < 5; attempt += 1) {
                content.style.width = `${100 / scale}%`;
                const requiredHeight = content.scrollHeight;
                const nextScale = Math.min(1, availableHeight / Math.max(requiredHeight, 1));
                if (Math.abs(nextScale - scale) < 0.005) {
                    scale = nextScale;
                    break;
                }
                scale = nextScale;
            }
            content.style.width = `${100 / scale}%`;
            content.style.transform = `scale(${scale})`;
            if (scale < 0.78) {
                toolbar.textContent = `This resume needed to be scaled to ${Math.round(scale * 100)}% to fit one page. Review readability in the print preview.`;
                setStatus(`PDF fitted to one page at ${Math.round(scale * 100)}% size. Review the print preview for readability.`);
            } else {
                setStatus('Export is ready on one A4 page. Choose “Save as PDF” in the print dialog.');
            }
            printWindow.focus();
            printWindow.print();
        }), 300);
        setError('');
    };

    const exportWord = async () => {
        const saved = await saveChanges();
        if (!saved) return;
        const blob = createDocx(previewDocument);
        const url = URL.createObjectURL(blob);
        const link = window.document.createElement('a');
        const filename = (previewDocument.name || 'resume').replace(/[\\/:*?"<>|]+/g, '').trim() || 'resume';
        link.href = url;
        link.download = `${filename}-updated.docx`;
        window.document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        setStatus('Word document downloaded.');
        setError('');
    };

    if (loading) return <section className="rounded-2xl bg-white p-5 shadow-md" role="status">Structuring your resume…</section>;
    if (error && !verifiedRewrites.length && !documentDraft.sections.length) {
        return <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-amber-900"><h3 className="text-xl font-bold">Resume editing unavailable</h3><p className="mt-2">{error}</p></section>;
    }

    return (
        <section className="rounded-2xl bg-white p-5 shadow-md" aria-labelledby="resume-edit-title">
            <div className="mb-5">
                <h3 id="resume-edit-title" className="text-xl font-bold text-gray-900">Build your updated resume</h3>
                <p className="mt-1 text-sm text-gray-600">The original PDF stays on the left for reference. The searchable PDF export is fitted to one A4 page; very dense resumes may be scaled down. Word exports can flow onto additional pages.</p>
            </div>

            <div className="mb-6 flex flex-col gap-4">
                <h4 className="font-bold text-gray-900">Suggested changes</h4>
                {highlights.length ? highlights.map((highlight, index) => {
                    const rewrite = verifiedRewrites.find((item) => item.id === highlight.rewriteId
                        || normalizeResumeText(item.original) === normalizeResumeText(highlight.excerpt));
                    const applied = rewrite && appliedRewrites.some((item) => item.id === rewrite.id);
                    return <article key={highlight.id || `${highlight.page}-${index}`} className={`rounded-xl border p-4 ${activeHighlightId === highlight.id ? 'border-amber-400 bg-amber-50' : 'border-gray-200'}`}>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold uppercase tracking-wide text-amber-800">
                            <span>Page {highlight.page}</span>
                            <span className={matchedHighlightIds.includes(highlight.id) ? 'text-green-700' : 'text-gray-500'}>
                                {matchedHighlightIds.includes(highlight.id) ? 'Passage highlighted in PDF' : 'Passage not found in PDF'}
                            </span>
                        </div>
                        <button type="button" aria-pressed={activeHighlightId === highlight.id} onClick={() => {
                            onSelectHighlight(highlight.id);
                            onSelectRewrite(rewrite?.id || highlight.rewriteId || null);
                        }} className="mt-2 block w-full rounded-lg border-l-4 border-amber-300 py-1 pl-3 text-left text-sm italic text-gray-700 hover:bg-amber-100/60">
                            “{highlight.excerpt}” · Show in original PDF
                        </button>
                        <p className="mt-3 text-sm font-semibold text-gray-900">{highlight.suggestedChange}</p>
                        <p className="mt-1 text-sm text-gray-600">{highlight.reason}</p>
                        {rewrite ? <>
                            <label htmlFor={`${rewrite.id}-${resume.id}`} className="mt-4 block text-xs font-semibold uppercase tracking-wide text-indigo-700">Example replacement · edit before applying</label>
                            <textarea id={`${rewrite.id}-${resume.id}`} rows={3} value={rewriteTexts[rewrite.id] || ''} onFocus={() => onSelectRewrite(rewrite.id)} onChange={(event) => setRewriteTexts((current) => ({ ...current, [rewrite.id]: event.target.value }))} className="mt-1 w-full rounded-xl border border-gray-300 bg-white p-3 text-sm" />
                            <div className="mt-3 flex flex-wrap gap-2">
                                <button type="button" onClick={() => updateRewrite(rewrite)} className="rounded-lg border border-indigo-300 px-3 py-1.5 text-sm font-semibold text-indigo-800">{applied ? 'Update resume preview' : 'Accept edit'}</button>
                                {applied && <button type="button" onClick={() => removeRewrite(rewrite.id)} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-semibold text-gray-700">Restore original</button>}
                            </div>
                        </> : highlight.exampleRewrite && <p className="mt-3 rounded-lg bg-indigo-50 p-3 text-sm text-gray-800"><span className="font-semibold text-indigo-800">Example edit: </span>{highlight.exampleRewrite}</p>}
                    </article>;
                }) : <p className="rounded-xl bg-gray-50 p-4 text-sm text-gray-600">No exact passages were available for suggestions.</p>}
            </div>

            <div className="grid gap-6 xl:grid-cols-2">
                <div>
                    <h4 className="mb-3 font-bold text-gray-900">Edit sections</h4>
                    <div className="mb-3 text-sm font-medium text-gray-700">
                        <label htmlFor={`resume-name-${resume.id}`}>Name</label>
                        <RichTextSectionEditor
                            id={`resume-name-${resume.id}`}
                            compact
                            value={documentDraft.nameFormattedContent || plainTextToRichHtml(documentDraft.name)}
                            onChange={(html, text) => setDocumentDraft((current) => ({ ...current, name: text, nameFormattedContent: html }))}
                        />
                    </div>
                    <div className="mb-4 text-sm font-medium text-gray-700">
                        <label htmlFor={`resume-contact-${resume.id}`}>Contact details</label>
                        <RichTextSectionEditor
                            id={`resume-contact-${resume.id}`}
                            value={documentDraft.contactFormattedContent || plainTextToRichHtml(documentDraft.contact)}
                            onChange={(html, text) => setDocumentDraft((current) => ({ ...current, contact: text, contactFormattedContent: html }))}
                        />
                    </div>
                    {documentDraft.sections.map((section, index) => <div key={`${section.heading}-${index}`} className="mb-4 text-sm font-medium text-gray-700">
                        <label htmlFor={`section-${index}-${resume.id}`}>{section.heading}</label>
                        <RichTextSectionEditor
                            id={`section-${index}-${resume.id}`}
                            value={section.formattedContent || plainTextToRichHtml(section.content)}
                            onChange={(html, text) => updateSection(index, html, text)}
                            allowDateAlignment
                        />
                    </div>)}
                </div>

                <div>
                    <h4 className="mb-3 font-bold text-gray-900">Updated Resume Preview</h4>
                    <article className="min-h-[640px] rounded-xl border border-gray-200 bg-white p-6 shadow-sm sm:p-8">
                        <header className="mb-5 border-b-2 border-slate-700 pb-3">
                            <div className="text-2xl font-bold text-gray-900 [&_p]:my-0 [&_a]:text-indigo-700 [&_a]:underline" dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(previewDocument.nameFormattedContent || plainTextToRichHtml(previewDocument.name)) }} />
                            {previewDocument.contact && <div className="mt-1 text-sm text-gray-600 [&_p]:my-0 [&_a]:text-indigo-700 [&_a]:underline" dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(previewDocument.contactFormattedContent || plainTextToRichHtml(previewDocument.contact)) }} />}
                        </header>
                        {previewDocument.sections.map((section, index) => {
                            return <section key={`${section.heading}-${index}`} className="mb-5">
                                <h6 className="mb-2 border-b border-slate-300 pb-1 text-sm font-bold uppercase tracking-wider text-slate-700">{section.heading}</h6>
                                <div className="space-y-0 text-sm leading-snug text-gray-800 [&_p]:my-0 [&_p.resume-date-line]:flex [&_p.resume-date-line]:justify-between [&_p.resume-date-line]:gap-2 [&_ul]:my-0 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-0 [&_ol]:list-decimal [&_ol]:pl-5" dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(section.formattedContent || renderSectionContent(section.content, section.boldLines)) }} />
                            </section>;
                        })}
                    </article>
                </div>
            </div>
            {!verifiedRewrites.length && <p className="mt-4 rounded-xl bg-gray-50 p-4 text-sm text-gray-600">No suggested bullet rewrites were available. You can still edit the structured sections and export your resume.</p>}
            {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
            {status && <p role="status" className="mt-3 text-sm text-gray-600">{status}</p>}
            <div className="mt-6 rounded-2xl border border-slate-200 bg-gradient-to-br from-slate-50 to-indigo-50/60 p-4 sm:p-5">
                <div className="mb-4">
                    <h4 className="font-semibold text-slate-900">Finish and export</h4>
                    <p className="mt-1 text-sm text-slate-600">Save your draft or download a copy in your preferred format.</p>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                    <button
                        type="button"
                        disabled={saving}
                        onClick={() => void saveChanges()}
                        className="group flex min-h-14 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-700 shadow-sm transition hover:border-slate-400 hover:bg-slate-50 hover:shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {saving ? <span className="size-4 animate-spin rounded-full border-2 border-slate-300 border-t-indigo-600" aria-hidden="true" /> : <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="size-4 text-slate-500"><path d="M3.5 3.5h11l2 2v11h-13v-13Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/><path d="M6 3.75v4h7v-4M6 16v-5h8v5" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/></svg>}
                        <span>{saving ? 'Saving draft…' : 'Save draft'}</span>
                    </button>
                    <button
                        type="button"
                        disabled={saving}
                        onClick={() => void exportPdf()}
                        className="group flex min-h-14 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-md shadow-indigo-900/15 transition hover:bg-indigo-700 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="size-4"><path d="M5 2.75h7l3 3v11.5H5V2.75Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/><path d="M12 2.75v3h3M7 12h6M7 14.5h6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
                        <span>Export updated PDF</span>
                    </button>
                    <button
                        type="button"
                        disabled={saving}
                        onClick={() => void exportWord()}
                        className="group flex min-h-14 items-center justify-center gap-2 rounded-xl border border-blue-200 bg-white px-4 py-3 text-sm font-semibold text-blue-800 shadow-sm transition hover:border-blue-300 hover:bg-blue-50 hover:shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="size-4"><path d="M5 2.75h7l3 3v11.5H5V2.75Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/><path d="M12 2.75v3h3M7 9.25l1 5.5 2-3 2 3 1-5.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
                        <span>Download Word <span className="font-medium text-blue-600">(.docx)</span></span>
                    </button>
                </div>
            </div>
        </section>
    );
};

export default ResumeDraftEditor;
