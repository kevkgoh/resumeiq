import {Link} from "react-router";
import ScoreCircle from "~/components/ScoreCircle";
import {useEffect, useState} from "react";
import {usePuterStore} from "~/lib/puter";

const ResumeCard = ({ resume: { id, companyName, jobTitle, feedback, imagePath }, onDelete }: { resume: Resume; onDelete?: (id: string) => void }) => {
    const { fs } = usePuterStore();
    const [resumeUrl, setResumeUrl] = useState('');
    const [confirmingDelete, setConfirmingDelete] = useState(false);

    useEffect(() => {
        const loadResume = async () => {
            const blob = await fs.read(imagePath);
            if(!blob) return;
            let url = URL.createObjectURL(blob);
            setResumeUrl(url);
        }

        loadResume();
    }, [imagePath]);

    const handleDelete = (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setConfirmingDelete(true);
    };

    return (
        <div className="resume-card animate-in fade-in duration-1000 relative">
            {onDelete && (
                <button
                    onClick={handleDelete}
                    className="absolute top-2 right-2 z-10 bg-red-500 hover:bg-red-600 text-white rounded-full w-8 h-8 flex items-center justify-center transition-colors shadow-lg cursor-pointer"
                    title="Delete resume"
                    aria-label="Delete resume"
                >
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <line x1="18" y1="6" x2="6" y2="18"></line>
                        <line x1="6" y1="6" x2="18" y2="18"></line>
                    </svg>
                </button>
            )}
            {confirmingDelete && onDelete && (
                <div className="absolute inset-0 z-20 flex items-center justify-center rounded-2xl bg-slate-950/50 p-4" onClick={(event) => event.stopPropagation()}>
                    <div role="alertdialog" aria-modal="true" aria-labelledby={`delete-resume-title-${id}`} className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
                        <div className="mb-3 flex size-10 items-center justify-center rounded-full bg-rose-100 text-rose-700">
                            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="size-5"><path d="M4.5 6h11m-9.5 0 .6 10h7.8l.6-10M8 6V4h4v2m-3 3v4m2-4v4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
                        </div>
                        <h3 id={`delete-resume-title-${id}`} className="text-lg font-bold text-slate-900">Delete this resume review?</h3>
                        <p className="mt-2 text-sm leading-relaxed text-slate-600">This permanently deletes the review, uploaded PDF, and preview image from your Puter storage. This action can’t be undone.</p>
                        <div className="mt-5 flex justify-end gap-2">
                            <button type="button" onClick={() => setConfirmingDelete(false)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400">Cancel</button>
                            <button type="button" onClick={() => { setConfirmingDelete(false); onDelete(id); }} className="rounded-lg bg-rose-600 px-3 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:ring-offset-2">Delete review</button>
                        </div>
                    </div>
                </div>
            )}
            <Link to={`/resume/${id}`} className="block">
                <div className="resume-card-header">
                    <div className="flex flex-col gap-2">
                        {companyName && <h2 className="!text-black font-bold break-words">{companyName}</h2>}
                        {jobTitle && <h3 className="text-lg break-words text-gray-500">{jobTitle}</h3>}
                        {!companyName && !jobTitle && <h2 className="!text-black font-bold">Resume</h2>}
                    </div>
                    <div className="flex-shrink-0">
                        <ScoreCircle score={feedback.overallScore} />
                    </div>
                </div>
                {resumeUrl && (
                    <div className="gradient-border animate-in fade-in duration-1000">
                        <div className="w-full h-full">
                            <img
                                src={resumeUrl}
                                alt="resume"
                                className="w-full h-[350px] max-sm:h-[200px] object-cover object-top"
                            />
                        </div>
                    </div>
                )}
            </Link>
        </div>
    )
}
export default ResumeCard
