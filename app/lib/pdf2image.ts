export interface PdfConversionResult {
    imageUrl: string;
    file: File | null;
    error?: string;
}

let pdfjsLib: any = null;
let isLoading = false;
let loadPromise: Promise<any> | null = null;

export async function loadPdfJs(): Promise<any> {
    if (pdfjsLib) return pdfjsLib;
    if (loadPromise) return loadPromise;

    isLoading = true;
    // @ts-expect-error - pdfjs-dist/build/pdf.mjs is not a module
    loadPromise = import("pdfjs-dist/build/pdf.mjs").then((lib) => {
        // Set the worker source to use local file
        lib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        pdfjsLib = lib;
        isLoading = false;
        return lib;
    });

    return loadPromise;
}

export async function convertPdfToImage(
    file: File
): Promise<PdfConversionResult> {
    try {
        const lib = await loadPdfJs();

        const arrayBuffer = await file.arrayBuffer();
        const pdf = await lib.getDocument({ data: arrayBuffer }).promise;
        const page = await pdf.getPage(1);

        const viewport = page.getViewport({ scale: 4 });
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d");

        canvas.width = viewport.width;
        canvas.height = viewport.height;

        if (context) {
            context.imageSmoothingEnabled = true;
            context.imageSmoothingQuality = "high";
        }

        await page.render({ canvasContext: context!, viewport }).promise;

        return new Promise((resolve) => {
            canvas.toBlob(
                (blob) => {
                    if (blob) {
                        // Create a File from the blob with the same name as the pdf
                        const originalName = file.name.replace(/\.pdf$/i, "");
                        const imageFile = new File([blob], `${originalName}.png`, {
                            type: "image/png",
                        });

                        resolve({
                            imageUrl: URL.createObjectURL(blob),
                            file: imageFile,
                        });
                    } else {
                        resolve({
                            imageUrl: "",
                            file: null,
                            error: "Failed to create image blob",
                        });
                    }
                },
                "image/png",
                1.0
            ); // Set quality to maximum (1.0)
        });
    } catch (err) {
        return {
            imageUrl: "",
            file: null,
            error: `Failed to convert PDF: ${err}`,
        };
    }
}

export type ExtractedPdfText = { pages: string[]; formattedPages: string[][] };

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]!));

export async function extractPdfPagesWithFormatting(file: File): Promise<ExtractedPdfText> {
    const lib = await loadPdfJs();
    const pdf = await lib.getDocument({ data: await file.arrayBuffer() }).promise;
    try {
        const pages: string[] = [];
        const formattedPages: string[][] = [];
        let remainingText = 60000;
        for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
            const page = await pdf.getPage(pageNumber);
            if (remainingText <= 0) {
                pages.push('');
                formattedPages.push([]);
                continue;
            }
            const content = await page.getTextContent();
            const positionedItems = content.items
                .filter((item: any) => typeof item.str === 'string' && item.str.trim() && item.transform)
                .map((item: any) => {
                    let font: any;
                    try {
                        if (page.commonObjs?.has?.(item.fontName)) font = page.commonObjs.get(item.fontName);
                    } catch { /* Some PDF.js font objects are not synchronously available. */ }
                    const fontDescription = `${item.fontName || ''} ${content.styles?.[item.fontName]?.fontFamily || ''} ${font?.name || ''}`;
                    const bold = font?.isBold === true || font?.bold === true
                        || /(?:^|[\s,_-])(bold|black|heavy|demi|semibold|semi-bold)(?:$|[\s,_-])/i.test(fontDescription)
                        || /(?:bold|black|heavy|demi|semibold|semi-bold)/i.test(fontDescription);
                    return { item, x: item.transform[4], y: item.transform[5], bold };
                })
                .sort((a: any, b: any) => b.y - a.y || a.x - b.x);
            const lines: { y: number; parts: { text: string; bold: boolean }[] }[] = [];
            positionedItems.forEach(({ item, y, bold }: { item: any; y: number; bold: boolean }) => {
                let line = lines.find((candidate) => Math.abs(candidate.y - y) < 3.5);
                if (!line) {
                    line = { y, parts: [] };
                    lines.push(line);
                }
                line.parts.push({ text: item.str.trim(), bold });
            });
            const sortedLines = lines.sort((a, b) => b.y - a.y).map((line) => {
                const parts = line.parts.map((part) => part.text).join(' ').replace(/\s+/g, ' ').trim();
                const formatted = line.parts.map((part) => part.bold
                    ? `<strong>${escapeHtml(part.text)}</strong>`
                    : escapeHtml(part.text)).join(' ').replace(/\s+/g, ' ').trim();
                return { text: parts, formatted };
            }).filter((line) => line.text);
            const pageText = sortedLines.map((line) => line.text).join('\n');
            const limitedText = pageText.slice(0, Math.min(12000, remainingText));
            pages.push(limitedText);
            let formattedRemaining = limitedText.length;
            const formattedLines: string[] = [];
            for (const line of sortedLines) {
                if (formattedRemaining <= 0) break;
                formattedLines.push(line.formatted);
                formattedRemaining -= line.text.length + 1;
            }
            formattedPages.push(formattedLines);
            remainingText -= limitedText.length;
        }
        return { pages, formattedPages };
    } finally {
        await pdf.destroy();
    }
}

export async function extractPdfPages(file: File): Promise<string[]> {
    return (await extractPdfPagesWithFormatting(file)).pages;
}
