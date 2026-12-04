import {Link, useNavigate, useParams} from "react-router";
import {useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent} from "react";
import {usePuterStore} from "~/lib/puter";
import Summary from "~/components/Summary";
import ATS from "~/components/ATS";
import Details from "~/components/Details";
import ActionableFeedback from "~/components/ActionableFeedback";
import ResumePdfViewer, { type ExportPage } from "~/components/ResumePdfViewer";
import ResumeDraftEditor from "~/components/ResumeDraftEditor";
import { normalizeResumeText } from "~/lib/utils";

const EMPTY_RESUME_HIGHLIGHTS: NonNullable<Feedback['resumeHighlights']> = [];
const EMPTY_APPLIED_REWRITES: AppliedResumeRewrite[] = [];

export const meta = () => ([
    { title: 'ResumeIQ | Review' },
    { name: 'description', content: 'Detailed overview of your resume' },
])


const Resume = () => {
    const { auth, isLoading, fs, kv } = usePuterStore();
    const { id } = useParams();
    const [resumeUrl, setResumeUrl] = useState('');
    const [feedback, setFeedback] = useState<Feedback | null>(null);
    const [resumeData, setResumeData] = useState<Resume | null>(null);
    const [versions, setVersions] = useState<Resume[]>([]);
    const [loadingReview, setLoadingReview] = useState(true);
    const [reviewError, setReviewError] = useState('');
    const [reloadCount, setReloadCount] = useState(0);
    const [activeHighlightId, setActiveHighlightId] = useState<string | null>(null);
    const [activeRewriteId, setActiveRewriteId] = useState<string | null>(null);
    const [matchedHighlightIds, setMatchedHighlightIds] = useState<string[]>([]);
    const [appliedRewrites, setAppliedRewrites] = useState<AppliedResumeRewrite[]>([]);
    const [exportPages, setExportPages] = useState<ExportPage[]>([]);
    const [pdfRendering, setPdfRendering] = useState(false);
    const [editWarnings, setEditWarnings] = useState<string[]>([]);
    const reviewLayoutRef = useRef<HTMLDivElement>(null);
    const isResizingPanes = useRef(false);
    const [referenceWidth, setReferenceWidth] = useState(50);
    const handleHighlightMatches = useCallback((ids: string[]) => {
        setMatchedHighlightIds((current) => current.length === ids.length && current.every((id, index) => id === ids[index]) ? current : ids);
    }, []);
    const handleAppliedRewritesChange = useCallback((edits: AppliedResumeRewrite[]) => {
        setAppliedRewrites(edits);
        setPdfRendering(true);
        setEditWarnings([]);
    }, []);
    const navigate = useNavigate();

    const updatePaneWidth = (clientX: number) => {
        const bounds = reviewLayoutRef.current?.getBoundingClientRect();
        if (!bounds || bounds.width === 0) return;
        const nextWidth = ((clientX - bounds.left) / bounds.width) * 100;
        setReferenceWidth(Math.min(70, Math.max(30, nextWidth)));
    };

    const originalResumeFilename = (() => {
        const suggestedName = resumeData?.originalFileName
            || `${resumeData?.companyName || 'resume'}${resumeData?.jobTitle ? `-${resumeData.jobTitle}` : ''}-original.pdf`;
        const safeName = suggestedName.replace(/[\\/:*?"<>|]+/g, '-').trim();
        return safeName.toLowerCase().endsWith('.pdf') ? safeName : `${safeName || 'original-resume'}.pdf`;
    })();

    const handleResizerPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
        event.preventDefault();
        isResizingPanes.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        updatePaneWidth(event.clientX);
    };

    const handleResizerPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (isResizingPanes.current) updatePaneWidth(event.clientX);
    };

    const finishPaneResize = (event: ReactPointerEvent<HTMLDivElement>) => {
        isResizingPanes.current = false;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    };

    const handleResizerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            setReferenceWidth((width) => Math.min(70, Math.max(30, width + (event.key === 'ArrowRight' ? 3 : -3))));
        } else if (event.key === 'Home' || event.key === 'End') {
            event.preventDefault();
            setReferenceWidth(event.key === 'Home' ? 30 : 70);
        }
    };

    // check if user is logged in (auth check)
    useEffect(() => {
        if(!isLoading && !auth.isAuthenticated) navigate(`/auth?next=/resume/${id}`);
    }, [isLoading])

    useEffect(() => {
        let active = true;
        const objectUrls: string[] = [];
        const loadResume = async () => {
            setLoadingReview(true);
            setReviewError('');
            setFeedback(null);
            setResumeData(null);
            setVersions([]);
            setResumeUrl('');
            setExportPages([]);
            try {
                if (!id) throw new Error('This review link is missing an ID.');
                const stored = await kv.get(`resume:${id}`);
                if (!stored) throw new Error('This saved review could not be found. It may have been deleted.');

                const data = JSON.parse(stored) as Resume;
                const rewrites = data.feedback.bulletRewrites || [];
                rewrites.forEach((rewrite, index) => { rewrite.id ||= `rewrite-${index}`; });
                const highlights = (data.feedback.resumeHighlights || []).map((highlight) => {
                    const rewrite = rewrites.find((item) => normalizeResumeText(item.original) === normalizeResumeText(highlight.excerpt));
                    return rewrite ? { ...highlight, rewriteId: rewrite.id, exampleRewrite: highlight.exampleRewrite || rewrite.rewrite } : highlight;
                });
                rewrites.forEach((rewrite, index) => {
                    if (!highlights.some((highlight) => highlight.rewriteId === rewrite.id)) {
                        highlights.push({ id: `rewrite-highlight-${index + 1}`, page: rewrite.page || 1, excerpt: rewrite.original, suggestedChange: rewrite.explanation, reason: rewrite.explanation, rewriteId: rewrite.id, exampleRewrite: rewrite.rewrite });
                    }
                });
                data.feedback.resumeHighlights = highlights;
                if (!data.resumePath || !data.feedback || typeof data.feedback.overallScore !== 'number') {
                    throw new Error('This saved review is incomplete. Return to the dashboard and upload the resume again.');
                }

                const storedVersions = await kv.list('resume:*', true) as KVItem[] | undefined;
                const groupId = data.versionGroupId || data.id;
                const relatedVersions = (storedVersions || [])
                    .map((item) => JSON.parse(item.value) as Resume)
                    .filter((item) => (item.versionGroupId || item.id) === groupId)
                    .sort((a, b) => (a.versionNumber || 1) - (b.versionNumber || 1));

                const resumeBlob = await fs.read(data.resumePath);
                if (!resumeBlob) throw new Error('The saved PDF is unavailable in Puter storage. It may have been removed.');
                const nextResumeUrl = URL.createObjectURL(new Blob([resumeBlob], { type: 'application/pdf' }));
                objectUrls.push(nextResumeUrl);
                if (!active) return;
                setResumeData(data);
                setVersions(relatedVersions);
                setResumeUrl(nextResumeUrl);
                setFeedback(data.feedback);
                setAppliedRewrites(data.appliedRewrites || []);
                setActiveHighlightId(data.feedback.resumeHighlights?.[0]?.id || null);
            } catch (error) {
                if (active) setReviewError(error instanceof Error ? error.message : 'Could not load this review. Please try again.');
            } finally {
                if (active) setLoadingReview(false);
            }
        };
        void loadResume();
        return () => {
            active = false;
            objectUrls.forEach((url) => URL.revokeObjectURL(url));
        };
    }, [id, kv, fs, reloadCount]);

    return (
        <main className="!pt-0">
            <nav className="resume-nav">
                <Link to="/" className="back-button">
                    <img src="/icons/back.svg" alt="logo" className="w-2.5 h-2.5" />
                    <span className="text-gray-800 text-sm font-semibold">Back to Homepage</span>
                </Link>
            </nav>
            <div
                ref={reviewLayoutRef}
                className="resume-review-layout"
                style={{ gridTemplateColumns: `minmax(0, ${referenceWidth}fr) 12px minmax(0, ${100 - referenceWidth}fr)` }}
            >
                <section className="feedback-section resume-reference-pane sticky top-0 h-screen !w-full min-w-0 items-stretch justify-center bg-[url('/images/bg-small.svg')] bg-cover max-lg:static max-lg:h-auto">
                    {resumeUrl && feedback && (
                        <ResumePdfViewer
                            pdfUrl={resumeUrl}
                            highlights={feedback.resumeHighlights || EMPTY_RESUME_HIGHLIGHTS}
                            activeId={activeHighlightId}
                            onMatchesChange={handleHighlightMatches}
                            edits={EMPTY_APPLIED_REWRITES}
                            onPagesRendered={setExportPages}
                            onRenderingChange={setPdfRendering}
                            onEditWarnings={setEditWarnings}
                        />
                    )}
                </section>
                <div
                    role="separator"
                    aria-label="Resize resume reference and review panels"
                    aria-orientation="vertical"
                    aria-valuemin={30}
                    aria-valuemax={70}
                    aria-valuenow={Math.round(referenceWidth)}
                    aria-valuetext={`Resume reference ${Math.round(referenceWidth)}%, review ${Math.round(100 - referenceWidth)}%`}
                    tabIndex={0}
                    onPointerDown={handleResizerPointerDown}
                    onPointerMove={handleResizerPointerMove}
                    onPointerUp={finishPaneResize}
                    onPointerCancel={finishPaneResize}
                    onLostPointerCapture={() => { isResizingPanes.current = false; }}
                    onKeyDown={handleResizerKeyDown}
                    className="resume-pane-resizer"
                >
                    <span aria-hidden="true" className="resume-pane-resizer-grip"><i /><i /><i /></span>
                </div>
                <section className="feedback-section resume-review-pane !w-full min-w-0">
                    <h2 className="text-4xl !text-black font-bold">Resume Review</h2>
                    {loadingReview ? (
                        <div role="status" className="flex flex-col items-center gap-4">
                            <img src="/images/resume-scan-2.gif" className="w-full" alt="Loading resume review" />
                            <p className="text-gray-600">Loading your saved review…</p>
                        </div>
                    ) : reviewError ? (
                        <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-5 text-red-800">
                            <p>{reviewError}</p>
                            <div className="mt-4 flex flex-wrap gap-3">
                                <button type="button" className="rounded-lg border border-red-300 px-4 py-2 font-semibold" onClick={() => setReloadCount((count) => count + 1)}>
                                    Retry loading review
                                </button>
                                <Link to="/upload" className="rounded-lg border border-gray-300 bg-white px-4 py-2 font-semibold text-gray-700">
                                    Upload a resume
                                </Link>
                            </div>
                        </div>
                    ) : feedback ? (
                        <div className="flex flex-col gap-8 animate-in fade-in duration-1000">
                            {resumeData && (
                                <section className="rounded-2xl bg-white p-5 shadow-md">
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                        <div>
                                            <h3 className="text-xl font-bold text-gray-900">Version {resumeData.versionNumber || 1}</h3>
                                            <p className="text-sm text-gray-600">
                                                {resumeData.createdAt ? new Date(resumeData.createdAt).toLocaleString() : 'Original review'}
                                            </p>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2">
                                            {resumeUrl && <a href={resumeUrl} download={originalResumeFilename} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:border-slate-400 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2">
                                                <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="size-4"><path d="M10 3.5v8m0 0 3-3m-3 3-3-3M4 13.5v2a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
                                                Download original resume
                                            </a>}
                                            <Link to={`/upload?revise=${resumeData.id}`} className="primary-button w-fit">
                                                Upload revised resume
                                            </Link>
                                        </div>
                                    </div>
                                </section>
                            )}
                            {resumeData && (
                                <ResumeDraftEditor
                                    resume={resumeData}
                                    appliedRewrites={appliedRewrites}
                                    onAppliedRewritesChange={handleAppliedRewritesChange}
                                    activeRewriteId={activeRewriteId}
                                    onSelectRewrite={(rewriteId) => {
                                        setActiveRewriteId(rewriteId);
                                        const highlight = (feedback.resumeHighlights || []).find((item) => item.rewriteId === rewriteId);
                                        if (highlight) setActiveHighlightId(highlight.id);
                                    }}
                                    highlights={feedback.resumeHighlights || EMPTY_RESUME_HIGHLIGHTS}
                                    matchedHighlightIds={matchedHighlightIds}
                                    activeHighlightId={activeHighlightId}
                                    onSelectHighlight={setActiveHighlightId}
                                />
                            )}
                            {versions.length > 1 && (
                                <section className="overflow-x-auto rounded-2xl bg-white p-5 shadow-md">
                                    <h3 className="mb-4 text-xl font-bold text-gray-900">Score history</h3>
                                    <table className="w-full min-w-[520px] text-left text-sm">
                                        <thead>
                                            <tr className="border-b text-gray-500">
                                                <th className="p-2">Version</th>
                                                <th className="p-2">Date</th>
                                                <th className="p-2">Overall</th>
                                                <th className="p-2">ATS</th>
                                                <th className="p-2">Tone</th>
                                                <th className="p-2">Content</th>
                                                <th className="p-2">Structure</th>
                                                <th className="p-2">Skills</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {versions.map((version) => (
                                                <tr key={version.id} className={`border-b last:border-0 ${version.id === resumeData?.id ? 'bg-indigo-50 font-semibold' : ''}`}>
                                                    <td className="p-2"><Link className="text-indigo-700 underline" to={`/resume/${version.id}`}>v{version.versionNumber || 1}</Link>{version.id === resumeData?.id ? ' (current)' : ''}</td>
                                                    <td className="p-2">{version.createdAt ? new Date(version.createdAt).toLocaleDateString() : '—'}</td>
                                                    <td className="p-2">{version.feedback?.overallScore ?? '—'}</td>
                                                    <td className="p-2">{version.feedback?.ATS?.score ?? '—'}</td>
                                                    <td className="p-2">{version.feedback?.toneAndStyle?.score ?? '—'}</td>
                                                    <td className="p-2">{version.feedback?.content?.score ?? '—'}</td>
                                                    <td className="p-2">{version.feedback?.structure?.score ?? '—'}</td>
                                                    <td className="p-2">{version.feedback?.skills?.score ?? '—'}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </section>
                            )}
                            <Summary feedback={feedback} />
                            <ATS score={feedback.ATS.score || 0} suggestions={feedback.ATS.tips || []} />
                            <ActionableFeedback feedback={feedback} />
                            <Details feedback={feedback} />
                        </div>
                    ) : null}
                </section>
            </div>
        </main>
    )
}
export default Resume
