import {useEffect, useState} from "react";
import {Link} from "react-router";
import ScoreCircle from "~/components/ScoreCircle";

export interface ApplicationListing extends TrackedApplication {
    resumes: Resume[];
}

const statusLabels: Record<ApplicationStatus, string> = {
    'not-tracked': 'Not tracked', preparing: 'Preparing', applied: 'Applied',
    interviewing: 'Interviewing', offer: 'Offer', rejected: 'Rejected', withdrawn: 'Withdrawn',
};
const statusStyles: Record<ApplicationStatus, string> = {
    'not-tracked': 'border-slate-200 bg-slate-100 text-slate-700',
    preparing: 'border-indigo-200 bg-indigo-50 text-indigo-700',
    applied: 'border-blue-200 bg-blue-50 text-blue-700',
    interviewing: 'border-violet-200 bg-violet-50 text-violet-700',
    offer: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    rejected: 'border-rose-200 bg-rose-50 text-rose-700',
    withdrawn: 'border-slate-200 bg-slate-100 text-slate-600',
};

const ApplicationCard = ({application, onSave, onDelete}: {
    application: ApplicationListing;
    onSave: (application: TrackedApplication) => Promise<void>;
    onDelete: (applicationId: string) => Promise<void>;
}) => {
    const latest = application.resumes[0];
    const [company, setCompany] = useState(application.companyName);
    const [role, setRole] = useState(application.jobTitle);
    const [status, setStatus] = useState<ApplicationStatus>(application.status);
    const [appliedDate, setAppliedDate] = useState(application.appliedDate || '');
    const [followUpDate, setFollowUpDate] = useState(application.followUpDate || '');
    const [notes, setNotes] = useState(application.notes || '');
    const [jobUrl, setJobUrl] = useState(application.jobUrl || '');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    useEffect(() => {
        setCompany(application.companyName); setRole(application.jobTitle); setStatus(application.status);
        setAppliedDate(application.appliedDate || ''); setFollowUpDate(application.followUpDate || ''); setNotes(application.notes || ''); setJobUrl(application.jobUrl || '');
    }, [application]);

    const save = async () => {
        setSaving(true); setError('');
        try {
            await onSave({...application, companyName: company.trim(), jobTitle: role.trim(), status,
                appliedDate: appliedDate || undefined, followUpDate: followUpDate || undefined,
                notes: notes.trim() || undefined, jobUrl: jobUrl.trim() || undefined, updatedAt: new Date().toISOString()});
        } catch { setError('Could not save these details. Please try again.'); }
        finally { setSaving(false); }
    };
    const input = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100';
    const label = 'flex flex-col gap-1.5 text-sm font-semibold text-slate-700';
    const today = new Date().toISOString().slice(0, 10);
    const due = !!followUpDate && followUpDate <= today && !['offer', 'rejected', 'withdrawn'].includes(status);

    return <article className="w-full rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center gap-3">
            <h2 className="!text-black text-2xl font-bold">{company || 'Company not set'}</h2>
            <span className={'rounded-full border px-3 py-1 text-xs font-semibold ' + statusStyles[status]}>{statusLabels[status]}</span>
            {due && <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">Follow-up due</span>}
            <button type="button" onClick={() => {
                if (window.confirm('Permanently delete this application and all ' + application.resumes.length + ' linked resume reviews and files?')) void onDelete(application.id);
            }} className="ml-auto rounded-lg px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50">Delete application</button>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className="text-slate-600">{role || 'Role not set'}</p>
            {application.jobUrl && <a href={application.jobUrl} target="_blank" rel="noreferrer" className="text-sm font-semibold text-indigo-700 hover:underline">View job listing ↗</a>}
        </div>
        {!latest && <div className="mt-4 flex flex-col gap-3 rounded-xl border border-dashed border-indigo-200 bg-indigo-50/60 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
                <p className="font-semibold text-slate-900">No resume review linked yet</p>
                <p className="mt-1 text-sm text-slate-600">Add a resume to get an ATS match for this role. You can import the job description from the listing URL or paste it on the next page.</p>
            </div>
            <Link to={`/upload?application=${encodeURIComponent(application.id)}`} className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2">
                Upload resume &amp; analyze
            </Link>
        </div>}
        {latest && <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 p-3">
            <ScoreCircle score={latest.feedback?.overallScore || 0} />
            <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-slate-800">Latest resume · v{latest.versionNumber || 1}</p>
                <p className="text-xs text-slate-500">{application.resumes.length} version{application.resumes.length === 1 ? '' : 's'} · {latest.createdAt ? new Date(latest.createdAt).toLocaleDateString() : 'Date unavailable'}</p>
            </div>
            <Link to={'/resume/' + latest.id} className="rounded-lg px-3 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-100">Open review</Link>
            <Link to={'/upload?revise=' + latest.id} className="rounded-lg border border-indigo-200 bg-white px-3 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-50">New version</Link>
        </div>}
        {application.resumes.length > 1 && <details className="mt-3 rounded-lg border border-slate-200 px-3 py-2">
            <summary className="cursor-pointer text-sm font-semibold text-slate-700">Resume version history</summary>
            <ul className="mt-2 divide-y divide-slate-100">{application.resumes.map((resume) => <li key={resume.id} className="flex justify-between gap-3 py-2 text-sm">
                <Link to={'/resume/' + resume.id} className="font-medium text-indigo-700 hover:underline">Version {resume.versionNumber || 1} · score {resume.feedback?.overallScore ?? '—'}</Link>
                <span className="text-xs text-slate-500">{resume.createdAt ? new Date(resume.createdAt).toLocaleDateString() : '—'}</span>
            </li>)}</ul>
        </details>}
        <div className="mt-5 grid gap-4 border-t border-slate-100 pt-5 sm:grid-cols-2 xl:grid-cols-4">
            <label className={label}>Company<input value={company} onChange={(e) => setCompany(e.target.value)} className={input} placeholder="Company name" /></label>
            <label className={label}>Role<input value={role} onChange={(e) => setRole(e.target.value)} className={input} placeholder="Job title" /></label>
            <label className={label}>Status<select value={status} onChange={(e) => setStatus(e.target.value as ApplicationStatus)} className={input}>{Object.entries(statusLabels).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
            <label className={label}>Applied date<input type="date" value={appliedDate} onChange={(e) => setAppliedDate(e.target.value)} className={input} /></label>
            <label className={label + ' sm:col-span-2'}>Job listing URL<input type="url" value={jobUrl} onChange={(e) => setJobUrl(e.target.value)} className={input} placeholder="https://…" /></label>
            <label className={label + ' sm:col-span-2'}>Next follow-up<input type="date" value={followUpDate} onChange={(e) => setFollowUpDate(e.target.value)} className={input} /></label>
            <label className={label + ' sm:col-span-2'}>Notes<textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className={input + ' resize-y'} placeholder="Interview details, contacts, or reminders…" /></label>
        </div>
        <div className="mt-4 flex items-center justify-between gap-3">
            {error ? <p role="alert" className="text-sm text-rose-700">{error}</p> : <span />}
            <button type="button" disabled={saving} onClick={() => void save()} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">{saving ? 'Saving…' : 'Save application details'}</button>
        </div>
    </article>;
};

export default ApplicationCard;
