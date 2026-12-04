type ResumeHighlight = NonNullable<Feedback['resumeHighlights']>[number];

const ResumeHighlights = ({
    highlights,
    matchedIds,
    activeId,
    onSelect,
    onSelectRewrite,
}: {
    highlights: ResumeHighlight[];
    matchedIds: string[];
    activeId: string | null;
    onSelect: (id: string) => void;
    onSelectRewrite: (id: string | null) => void;
}) => (
    <section className="rounded-2xl bg-white p-5 shadow-md" aria-labelledby="resume-highlights-title">
        <h3 id="resume-highlights-title" className="text-xl font-bold text-gray-900">Suggested changes on your resume</h3>
        <p className="mb-4 mt-1 text-sm text-gray-600">Select a suggestion to jump to its passage in the PDF. Suggestions are editing directions; keep every detail accurate to your experience.</p>
        {highlights.length ? (
            <div className="flex flex-col gap-3">
                {highlights.map((highlight, index) => (
                    <button
                        key={highlight.id || `${highlight.page}-${index}`}
                        type="button"
                        aria-pressed={activeId === highlight.id}
                        onClick={() => { onSelect(highlight.id); onSelectRewrite(highlight.rewriteId || null); }}
                        className={`w-full rounded-xl border p-4 text-left transition-colors ${activeId === highlight.id ? 'border-amber-400 bg-amber-50' : 'border-gray-200 hover:bg-gray-50'}`}
                    >
                        <span className="text-xs font-semibold uppercase tracking-wide text-amber-800">Page {highlight.page}</span>
                        <span className={`ml-2 text-xs ${matchedIds.includes(highlight.id) ? 'text-green-700' : 'text-gray-500'}`}>
                            {matchedIds.includes(highlight.id) ? 'Passage highlighted' : 'Passage not found verbatim'}
                        </span>
                        <span className="mt-1 block border-l-4 border-amber-300 pl-3 text-sm italic text-gray-700">“{highlight.excerpt}”</span>
                        <span className="mt-3 block text-sm font-semibold text-gray-900">Suggested change</span>
                        <span className="mt-1 block text-sm text-gray-800">{highlight.suggestedChange}</span>
                        {highlight.exampleRewrite && <><span className="mt-3 block text-sm font-semibold text-indigo-800">Example edit</span><span className="mt-1 block rounded-lg bg-indigo-50 p-3 text-sm text-gray-800">{highlight.exampleRewrite}</span></>}
                        <span className="mt-2 block text-sm text-gray-600">{highlight.reason}</span>
                    </button>
                ))}
            </div>
        ) : (
            <p className="rounded-xl bg-gray-50 p-4 text-sm text-gray-600">The analysis didn’t find exact passages it could confidently link to the PDF. Use the improvement plan below for general suggestions.</p>
        )}
    </section>
);

export default ResumeHighlights;
