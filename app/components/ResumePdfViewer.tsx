import { useEffect, useRef, useState } from "react";
import { loadPdfJs } from "~/lib/pdf2image";
import { normalizeResumeText } from "~/lib/utils";

type ResumeHighlight = NonNullable<Feedback['resumeHighlights']>[number];
type HighlightBox = { id: string; left: number; top: number; width: number; height: number };
type PageLayout = { pageNumber: number; width: number; height: number; boxes: HighlightBox[] };
export type ExportPage = { pageNumber: number; width: number; height: number; dataUrl: string };

type PdfTextRun = { item: any; start: number; end: number; compactStart: number; compactEnd: number; x: number; y: number; width: number; height: number };

const ResumePdfViewer = ({
    pdfUrl,
    highlights,
    activeId,
    onMatchesChange,
    edits,
    onPagesRendered,
    onRenderingChange,
    onEditWarnings,
}: {
    pdfUrl: string;
    highlights: ResumeHighlight[];
    activeId: string | null;
    onMatchesChange: (ids: string[]) => void;
    edits: AppliedResumeRewrite[];
    onPagesRendered: (pages: ExportPage[]) => void;
    onRenderingChange: (rendering: boolean) => void;
    onEditWarnings: (warnings: string[]) => void;
}) => {
    const [pdfDocument, setPdfDocument] = useState<any>(null);
    const [pageCount, setPageCount] = useState(0);
    const [pageLayouts, setPageLayouts] = useState<PageLayout[]>([]);
    const [error, setError] = useState('');
    const viewerRef = useRef<HTMLDivElement>(null);
    const canvasRefs = useRef<Record<number, HTMLCanvasElement | null>>({});
    const pageRefs = useRef<Record<number, HTMLDivElement | null>>({});

    useEffect(() => {
        let active = true;
        let loadingTask: any;
        setPdfDocument(null);
        setPageCount(0);
        setPageLayouts([]);
        onMatchesChange([]);
        setError('');

        const loadDocument = async () => {
            try {
                const pdfjs = await loadPdfJs();
                loadingTask = pdfjs.getDocument(pdfUrl);
                const document = await loadingTask.promise;
                if (!active) {
                    await document.destroy();
                    return;
                }
                setPdfDocument(document);
                setPageCount(document.numPages);
            } catch {
                if (active) setError('Could not display this PDF. Try re-uploading the resume.');
            }
        };
        void loadDocument();

        return () => {
            active = false;
            if (loadingTask) void loadingTask.destroy();
        };
    }, [pdfUrl, onMatchesChange]);

    useEffect(() => {
        if (!pdfDocument || !pageCount) return;
        let active = true;
        const renderTasks: any[] = [];

        const renderPages = async () => {
            const layouts: PageLayout[] = [];
            const renderedPages: ExportPage[] = [];
            const warnings: string[] = [];
            onRenderingChange(true);
            onPagesRendered([]);
            try {
                const pdfjs = await loadPdfJs();
                for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
                    const page = await pdfDocument.getPage(pageNumber);
                    if (!active) return;
                    const viewport = page.getViewport({ scale: 2 });
                    const canvas = canvasRefs.current[pageNumber];
                    const context = canvas?.getContext('2d');
                    if (!canvas || !context) throw new Error('Canvas unavailable');
                    canvas.width = viewport.width;
                    canvas.height = viewport.height;
                    const renderTask = page.render({ canvasContext: context, viewport });
                    renderTasks.push(renderTask);
                    await renderTask.promise;

                    const textContent = await page.getTextContent();
                    const textItems = textContent.items.filter((item: any) => typeof item.str === 'string' && item.str.trim());
                    const normalizedItems: PdfTextRun[] = [];
                    let pageText = '';
                    let compactPageText = '';
                    textItems.forEach((item: any) => {
                        const text = normalizeResumeText(item.str);
                        if (!text) return;
                        if (pageText) pageText += ' ';
                        const start = pageText.length;
                        pageText += text;
                        const compactText = text.replace(/\s/g, '');
                        const compactStart = compactPageText.length;
                        compactPageText += compactText;
                        if (!item.transform || item.transform.length < 6) return;
                        const transform = pdfjs.Util.transform(viewport.transform, item.transform);
                        const height = Math.max(Math.hypot(transform[2], transform[3]), 8);
                        normalizedItems.push({
                            item,
                            start,
                            end: pageText.length,
                            compactStart,
                            compactEnd: compactPageText.length,
                            x: transform[4],
                            y: transform[5] - height * 0.85,
                            width: Math.max(item.width * viewport.scale, 4),
                            height,
                        });
                    });

                    for (const edit of edits.filter((candidate) => candidate.page === pageNumber)) {
                        const original = normalizeResumeText(edit.original);
                        let start = pageText.indexOf(original);
                        let end = start + original.length;
                        let compactMatch = false;
                        if (start < 0) {
                            const compactOriginal = original.replace(/\s/g, '');
                            start = compactPageText.indexOf(compactOriginal);
                            if (start >= 0) {
                                end = start + compactOriginal.length;
                                compactMatch = true;
                            }
                        }
                        if (start < 0 || !edit.replacement.trim()) {
                            warnings.push(`Could not locate the original bullet for edit ${edit.id} on page ${pageNumber}.`);
                            continue;
                        }
                        const matchingRuns = normalizedItems.filter((run) => compactMatch
                            ? run.compactStart < end && run.compactEnd > start
                            : run.start < end && run.end > start);
                        const partialRun = matchingRuns.some((run) => compactMatch
                            ? run.compactStart < start || run.compactEnd > end
                            : run.start < start || run.end > end);
                        if (!matchingRuns.length || partialRun) {
                            warnings.push(`The original bullet for edit ${edit.id} does not match a complete PDF text block. It was left unchanged.`);
                            continue;
                        }

                        const left = Math.min(...matchingRuns.map((run) => run.x));
                        const top = Math.min(...matchingRuns.map((run) => run.y));
                        const bottom = Math.max(...matchingRuns.map((run) => run.y + run.height));
                        const originalRight = Math.max(...matchingRuns.map((run) => run.x + run.width));
                        const nearbyTextRight = normalizedItems
                            .filter((run) => !matchingRuns.includes(run) && run.x >= originalRight - 2 && run.y < bottom && run.y + run.height > top)
                            .reduce((nearest, run) => Math.min(nearest, run.x), viewport.width - 28);
                        const boxLeft = Math.max(0, left - 3);
                        const boxTop = Math.max(0, top - 2);
                        const boxWidth = Math.max(0, nearbyTextRight - boxLeft - 3);
                        const lowerRuns = normalizedItems.filter((run) => !matchingRuns.includes(run)
                            && run.y >= bottom + 2
                            && run.x >= boxLeft - 8
                            && run.x < nearbyTextRight + 4);
                        const nextLineTop = lowerRuns.length ? Math.min(...lowerRuns.map((run) => run.y)) : viewport.height - 24;
                        const boxHeight = Math.max(bottom - top + 4, nextLineTop - boxTop - 3);
                        const context = canvas.getContext('2d');
                        if (!context || boxWidth < 20 || boxHeight < 8) {
                            warnings.push(`Could not create a safe replacement area for edit ${edit.id}.`);
                            continue;
                        }

                        const sourceRun = [...matchingRuns].sort((first, second) => second.width - first.width)[0];
                        const sourceFontName = sourceRun.item.fontName;
                        const fontFamily = textContent.styles?.[sourceFontName]?.fontFamily || 'Arial, sans-serif';
                        const runHeights = matchingRuns.map((run) => run.height).sort((first, second) => first - second);
                        // Use the typical source run height. Using the smallest run (often a
                        // superscript or mixed-style fragment) made the entire replacement look undersized.
                        const fontSize = runHeights[Math.floor(runHeights.length / 2)];
                        context.font = `${fontSize}px "${fontFamily}", Arial, sans-serif`;
                        const lines: string[] = [];
                        let line = '';
                        for (const word of edit.replacement.trim().split(/\s+/)) {
                            const candidate = line ? `${line} ${word}` : word;
                            if (line && context.measureText(candidate).width > boxWidth - 8) {
                                lines.push(line);
                                line = word;
                            } else {
                                line = candidate;
                            }
                        }
                        if (line) lines.push(line);
                        const lineHeight = fontSize * 1.22;
                        if (lines.length * lineHeight > boxHeight - 4) {
                            warnings.push(`Edit ${edit.id} needs ${lines.length} lines but only ${Math.floor((boxHeight - 4) / lineHeight)} fit before the next resume content. Shorten it before exporting.`);
                            continue;
                        }

                        context.save();
                        context.fillStyle = '#ffffff';
                        context.fillRect(boxLeft, boxTop, boxWidth, boxHeight);
                        context.fillStyle = '#1f2937';
                        context.font = `${fontSize}px "${fontFamily}", Arial, sans-serif`;
                        context.textBaseline = 'top';
                        lines.forEach((line, index) => context.fillText(line, boxLeft + 4, boxTop + 2 + index * lineHeight));
                        context.restore();
                    }

                    const boxes: HighlightBox[] = [];
                    for (const highlight of highlights) {
                        if (highlight.page !== pageNumber || !highlight.excerpt?.trim()) continue;
                        if (edits.some((edit) => edit.page === pageNumber && normalizeResumeText(edit.original) === normalizeResumeText(highlight.excerpt))) continue;
                        const excerpt = normalizeResumeText(highlight.excerpt);
                        let matchStart = pageText.indexOf(excerpt);
                        let matchEnd = matchStart + excerpt.length;
                        let compactMatch = false;
                        if (matchStart < 0) {
                            const compactExcerpt = excerpt.replace(/\s/g, '');
                            matchStart = compactPageText.indexOf(compactExcerpt);
                            if (matchStart < 0) continue;
                            matchEnd = matchStart + compactExcerpt.length;
                            compactMatch = true;
                        }
                        normalizedItems
                            .filter(({ start, end, compactStart, compactEnd }) => compactMatch
                                ? compactStart < matchEnd && compactEnd > matchStart
                                : start < matchEnd && end > matchStart)
                            .forEach(({ item }) => {
                                const transform = item.transform;
                                if (!transform || transform.length < 6) return;
                                const viewportTransform = pdfjs.Util.transform(viewport.transform, transform);
                                const height = Math.max(Math.hypot(viewportTransform[2], viewportTransform[3]), 8);
                                const width = Math.max(item.width * viewport.scale, 4);
                                boxes.push({
                                    id: highlight.id,
                                    left: Math.max(0, viewportTransform[4] / viewport.width * 100),
                                    top: Math.max(0, (viewportTransform[5] - height * 0.85) / viewport.height * 100),
                                    width: Math.min(width / viewport.width * 100, 100 - viewportTransform[4] / viewport.width * 100),
                                    height: Math.max(height / viewport.height * 100, 0.8),
                                });
                            });
                    }
                    layouts.push({ pageNumber, width: viewport.width, height: viewport.height, boxes });
                    renderedPages.push({ pageNumber, width: viewport.width, height: viewport.height, dataUrl: canvas.toDataURL('image/png') });
                }
                if (active) {
                    setPageLayouts(layouts);
                    onMatchesChange([...new Set(layouts.flatMap((layout) => layout.boxes.map((box) => box.id)))]);
                    onPagesRendered(renderedPages);
                    onEditWarnings(warnings);
                }
            } catch {
                if (active) setError('A page in this PDF could not be rendered. Try uploading the PDF again.');
            } finally {
                if (active) onRenderingChange(false);
            }
        };

        void renderPages();
        return () => {
            active = false;
            renderTasks.forEach((task) => task.cancel());
        };
    }, [pdfDocument, pageCount, highlights, onMatchesChange, edits, onPagesRendered, onRenderingChange, onEditWarnings]);

    useEffect(() => {
        if (!activeId) return;
        const highlight = highlights.find((item) => item.id === activeId);
        if (highlight) pageRefs.current[highlight.page]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, [activeId, highlights, pageLayouts]);

    return (
        <div ref={viewerRef} className="flex max-h-[calc(100vh-2rem)] max-sm:max-h-[70vh] flex-col gap-4 overflow-y-auto rounded-2xl bg-gray-100 p-3">
            <div className="sticky top-0 z-10 rounded-lg bg-white/95 px-3 py-2 text-sm text-gray-600 shadow-sm">
                Original resume for reference. Select a suggestion to locate its passage. {pageCount > 0 && `${pageCount} page${pageCount === 1 ? '' : 's'}`}
            </div>
            {error ? (
                <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-700">{error}</p>
            ) : pageCount === 0 ? (
                <p role="status" className="p-4 text-center text-gray-600">Loading PDF…</p>
            ) : (
                Array.from({ length: pageCount }, (_, index) => {
                    const pageNumber = index + 1;
                    const layout = pageLayouts.find((item) => item.pageNumber === pageNumber);
                    return (
                        <div
                            key={pageNumber}
                            ref={(element) => { pageRefs.current[pageNumber] = element; }}
                            className="relative mx-auto w-full max-w-3xl bg-white shadow-md"
                            style={layout ? { aspectRatio: `${layout.width} / ${layout.height}` } : undefined}
                        >
                            <canvas ref={(element) => { canvasRefs.current[pageNumber] = element; }} className="block h-auto w-full" />
                            {layout?.boxes.map((box, index) => (
                                <div
                                    key={`${box.id}-${index}`}
                                    aria-hidden="true"
                                    className={`pointer-events-none absolute rounded-sm ${box.id === activeId ? 'bg-amber-300/60 ring-2 ring-amber-600' : 'bg-yellow-300/45 ring-1 ring-yellow-500/70'}`}
                                    style={{ left: `${box.left}%`, top: `${box.top}%`, width: `${box.width}%`, height: `${box.height}%` }}
                                />
                            ))}
                            <span className="absolute bottom-2 right-2 rounded bg-white/90 px-2 py-1 text-xs text-gray-600">Page {pageNumber}</span>
                        </div>
                    );
                })
            )}
        </div>
    );
};

export default ResumePdfViewer;
