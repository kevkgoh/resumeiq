import type { Route } from "./+types/home";
import Navbar from "~/components/Navbar";
import ApplicationCard, { type ApplicationListing } from "~/components/ApplicationCard";
import {usePuterStore} from "~/lib/puter";
import {Link, useNavigate} from "react-router";
import {useCallback, useEffect, useRef, useState} from "react";
import {createResumeBackup, importResumeBackup} from "~/lib/resumeBackup";
import {createApplicationWorkbook, parseApplicationWorkbook, type ApplicationSpreadsheetRow} from "~/lib/applicationSpreadsheet";
import {generateUUID} from "~/lib/utils";

type SpreadsheetPreview = { fileName: string; rows: ApplicationSpreadsheetRow[] };

export function meta({}: Route.MetaArgs) {
  return [
    { title: "ResumeIQ" },
    { name: "description", content: "AI-powered feedback for your dream job!" },
  ];
}

export default function Home() {
  const { auth, kv, fs } = usePuterStore();
  const navigate = useNavigate();
  const [applications, setApplications] = useState<ApplicationListing[]>([]);
  const [loadingResumes, setLoadingResumes] = useState(false);
  const [dashboardError, setDashboardError] = useState('');
  const [analysisTimedOut, setAnalysisTimedOut] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ApplicationStatus>('all');
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupProgress, setBackupProgress] = useState('');
  const [backupError, setBackupError] = useState('');
  const [backupSuccess, setBackupSuccess] = useState('');
  const backupInputRef = useRef<HTMLInputElement>(null);
  const excelInputRef = useRef<HTMLInputElement>(null);
  const backupMenuRef = useRef<HTMLDetailsElement>(null);
  const [spreadsheetPreview, setSpreadsheetPreview] = useState<SpreadsheetPreview | null>(null);
  const [spreadsheetImportMode, setSpreadsheetImportMode] = useState<'update' | 'skip'>('update');

  useEffect(() => {
    if (sessionStorage.getItem('resume-analysis-timeout')) {
      sessionStorage.removeItem('resume-analysis-timeout');
      setAnalysisTimedOut(true);
    }
  }, []);

  // Check for User Auth
  useEffect(() => {
    if(!auth.isAuthenticated) navigate('/auth?next=/');
  }, [auth.isAuthenticated])

  const loadResumes = useCallback(async () => {
    setLoadingResumes(true);
    setDashboardError('');
    try {
      const [storedResumes, storedApplications] = await Promise.all([
        kv.list('resume:*', true) as Promise<KVItem[] | undefined>,
        kv.list('application:*', true) as Promise<KVItem[] | undefined>,
      ]);
      const parsedResumes = (storedResumes || []).map((item) => JSON.parse(item.value) as Resume);
      const trackerRecords = new Map((storedApplications || []).map((item) => {
        const application = JSON.parse(item.value) as TrackedApplication;
        return [application.id || item.key.replace(/^application:/, ''), application] as const;
      }));
      const grouped = new Map<string, Resume[]>();
      parsedResumes.forEach((resume) => {
        const applicationId = resume.applicationId || resume.versionGroupId || resume.id;
        grouped.set(applicationId, [...(grouped.get(applicationId) || []), resume]);
      });
      const listings: ApplicationListing[] = Array.from(grouped, ([id, versions]) => {
        const sortedVersions = versions.sort((a, b) => (b.versionNumber || 1) - (a.versionNumber || 1)
          || (b.createdAt || '').localeCompare(a.createdAt || ''));
        const latest = sortedVersions[0];
        const saved = trackerRecords.get(id);
        return {
          id,
          companyName: saved?.companyName || latest.companyName || '',
          jobTitle: saved?.jobTitle || latest.jobTitle || '',
          status: saved?.status || 'not-tracked',
          appliedDate: saved?.appliedDate,
          followUpDate: saved?.followUpDate,
          notes: saved?.notes,
          jobUrl: saved?.jobUrl || latest.jobUrl,
          createdAt: saved?.createdAt || latest.createdAt,
          updatedAt: saved?.updatedAt || latest.createdAt,
          resumes: sortedVersions,
        } satisfies ApplicationListing;
      });
      trackerRecords.forEach((application, id) => {
        if (grouped.has(id)) return;
        listings.push({
          ...application,
          id,
          status: application.status || 'not-tracked',
          resumes: [],
        });
      });
      listings.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
      setApplications(listings);
    } catch {
      setDashboardError('Could not load your saved reviews. Check your connection and try again.');
    } finally {
      setLoadingResumes(false);
    }
  }, [kv]);

  // Display all the submitted resumes' feedbacks & ratings
  useEffect(() => {
    void loadResumes();
  }, [loadResumes]);

  const saveApplication = async (application: TrackedApplication) => {
    const { id, companyName, jobTitle, status, appliedDate, followUpDate, notes, jobUrl, createdAt, updatedAt } = application;
    const record: TrackedApplication = { id, companyName, jobTitle, status, appliedDate, followUpDate, notes, jobUrl, createdAt, updatedAt };
    const saved = await kv.set(`application:${id}`, JSON.stringify(record));
    if (!saved) throw new Error('Application details were not saved.');
    setApplications((current) => current.map((item) => item.id === id ? { ...item, ...record } : item));
  };

  const exportBackup = async () => {
    setBackupBusy(true); setBackupError(''); setBackupSuccess(''); setBackupProgress('Preparing your backup…');
    try {
      const backup = await createResumeBackup({kv, fs});
      const downloadUrl = URL.createObjectURL(backup);
      const anchor = document.createElement('a');
      anchor.href = downloadUrl;
      anchor.download = `resumeiq-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
      setBackupSuccess('Backup downloaded. Keep this file somewhere private; it contains your resumes and personal information.');
    } catch (error) {
      setBackupError(error instanceof Error ? error.message : 'Could not create the backup. Please try again.');
    } finally {
      setBackupBusy(false); setBackupProgress('');
    }
  };

  const exportExcel = async () => {
    setBackupBusy(true); setBackupError(''); setBackupSuccess(''); setBackupProgress('Preparing your Excel tracker…');
    try {
      const workbook = createApplicationWorkbook(applications);
      const blob = new Blob([workbook], {type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
      const downloadUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = downloadUrl;
      anchor.download = `resumeiq-application-tracker-${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
      setBackupSuccess('Excel tracker downloaded. It contains application details only; use JSON backup to restore resumes and review data.');
    } catch (error) {
      setBackupError(error instanceof Error ? error.message : 'Could not create the Excel tracker. Please try again.');
    } finally {
      setBackupBusy(false); setBackupProgress('');
    }
  };

  const previewExcel = async (file?: File) => {
    if (!file) return;
    setBackupError(''); setBackupSuccess('');
    try {
      if (!/\.xlsx?$/i.test(file.name)) throw new Error('Choose an Excel .xlsx or .xls workbook.');
      if (file.size > 10 * 1024 * 1024) throw new Error('Excel imports are limited to 10 MB.');
      const rows = parseApplicationWorkbook(await file.arrayBuffer());
      if (!rows.length) throw new Error('No application rows were found in the Applications sheet.');
      const idCounts = new Map<string, number>();
      rows.forEach((row) => { if (row.id) idCounts.set(row.id, (idCounts.get(row.id) || 0) + 1); });
      rows.forEach((row) => {
        if (row.id && (idCounts.get(row.id) || 0) > 1) row.errors.push('Application ID appears more than once in this file.');
      });
      setSpreadsheetImportMode('update');
      setSpreadsheetPreview({fileName: file.name, rows});
    } catch (error) {
      setBackupError(error instanceof Error ? error.message : 'Could not read this Excel workbook.');
    } finally {
      if (excelInputRef.current) excelInputRef.current.value = '';
    }
  };

  const importExcelRows = async () => {
    if (!spreadsheetPreview) return;
    const validRows = spreadsheetPreview.rows.filter((row) => row.errors.length === 0);
    if (!validRows.length) return;
    setBackupBusy(true); setBackupError(''); setBackupSuccess(''); setBackupProgress('Importing application details…');
    try {
      const existing = new Map(applications.map((application) => [application.id, application]));
      let added = 0;
      let updated = 0;
      let skipped = 0;
      for (const row of validRows) {
        const current = row.id ? existing.get(row.id) : undefined;
        if (current && spreadsheetImportMode === 'skip') { skipped += 1; continue; }
        const id = row.id || generateUUID();
        const record: TrackedApplication = {
          id,
          companyName: row.companyName,
          jobTitle: row.jobTitle,
          status: row.status || current?.status || 'not-tracked',
          appliedDate: row.appliedDate || current?.appliedDate,
          followUpDate: row.followUpDate || current?.followUpDate,
          notes: row.notes || current?.notes,
          jobUrl: row.jobUrl || current?.jobUrl,
          createdAt: current?.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        const saved = await kv.set(`application:${id}`, JSON.stringify(record));
        if (!saved) throw new Error(`Could not save the row for ${row.companyName}. Some earlier rows may already have been imported.`);
        if (current) updated += 1; else added += 1;
        existing.set(id, {...record, resumes: current?.resumes || []});
      }
      await loadResumes();
      const invalidCount = spreadsheetPreview.rows.length - validRows.length;
      setBackupSuccess(`Excel import complete: ${added} added, ${updated} updated, ${skipped} skipped${invalidCount ? `, ${invalidCount} invalid row${invalidCount === 1 ? '' : 's'} ignored` : ''}.`);
      setSpreadsheetPreview(null);
    } catch (error) {
      setBackupError(error instanceof Error ? error.message : 'Excel import did not complete. Please review your data and try again.');
    } finally {
      setBackupBusy(false); setBackupProgress('');
    }
  };

  const importBackup = async (file?: File) => {
    if (!file) return;
    setBackupBusy(true); setBackupError(''); setBackupSuccess('');
    try {
      const result = await importResumeBackup(file, {kv, fs}, setBackupProgress);
      await loadResumes();
      const added = `Added ${result.resumeCount} resume review${result.resumeCount === 1 ? '' : 's'} and ${result.applicationCount} application${result.applicationCount === 1 ? '' : 's'}.`;
      const skipped = ` Skipped ${result.skippedResumeCount} existing resume review${result.skippedResumeCount === 1 ? '' : 's'} and ${result.skippedApplicationCount} existing application${result.skippedApplicationCount === 1 ? '' : 's'}.`;
      setBackupSuccess(added + skipped);
    } catch (error) {
      setBackupError(error instanceof Error ? error.message : 'Could not import this backup. Please try again.');
    } finally {
      setBackupBusy(false); setBackupProgress('');
      if (backupInputRef.current) backupInputRef.current.value = '';
    }
  };

  const handleDeleteApplication = async (id: string) => {
    try {
      const application = applications.find((item) => item.id === id);
      if (!application) {
        setDashboardError('This application could not be found. Refresh the page and try again.');
        return;
      }

      const filePaths = [...new Set(application.resumes.flatMap((resume) => [resume.imagePath, resume.resumePath]).filter(Boolean))];
      await Promise.all(filePaths.map((path) => fs.delete(path)));
      await Promise.all(application.resumes.map((resume) => kv.del(`resume:${resume.id}`)));
      await kv.del(`application:${id}`);
      await loadResumes();
    } catch (error) {
      console.error('Failed to delete application:', error);
      setDashboardError('Could not fully delete this application and its stored files. Refresh the page and retry.');
    }
  };

  const filteredApplications = applications.filter((application) => {
    const matchesStatus = statusFilter === 'all' || application.status === statusFilter;
    const query = searchQuery.trim().toLocaleLowerCase();
    const matchesQuery = !query || `${application.companyName} ${application.jobTitle} ${application.notes || ''}`.toLocaleLowerCase().includes(query);
    return matchesStatus && matchesQuery;
  });
  const today = new Date().toISOString().slice(0, 10);
  const activeCount = applications.filter((item) => ['preparing', 'applied', 'interviewing'].includes(item.status)).length;
  const interviewCount = applications.filter((item) => item.status === 'interviewing').length;
  const offerCount = applications.filter((item) => item.status === 'offer').length;
  const followUpCount = applications.filter((item) => item.followUpDate && item.followUpDate <= today && !['offer', 'rejected', 'withdrawn'].includes(item.status)).length;

  return <main className="bg-[url('/images/bg-main.svg')] bg-cover">
    <Navbar />

    <section className="main-section">
      <div className="w-full max-w-6xl">
        <div className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="mb-2 text-sm font-semibold uppercase tracking-[0.18em] text-indigo-700">Job search workspace</p>
            <h1 className="!text-4xl max-sm:!text-3xl">Applications</h1>
            <p className="mt-3 max-w-2xl text-base text-slate-600">Track your progress and keep each job’s resume versions together.</p>
          </div>
          <div className="application-header-actions">
            <Link to="/upload" className="primary-button add-application-button w-fit shrink-0 text-base font-semibold">+ Add application</Link>
            <details ref={backupMenuRef} className="backup-menu">
              <summary className="backup-menu-trigger">
                <span>Backup &amp; restore</span>
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="size-4"><path d="m5 7.5 5 5 5-5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>
              </summary>
              <div className="backup-menu-panel">
                <p className="backup-menu-heading">Your data</p>
                <button type="button" onClick={() => { if (backupMenuRef.current) backupMenuRef.current.open = false; void exportBackup(); }} disabled={backupBusy} className="backup-menu-item">
                  <span>Export full JSON backup</span><span className="backup-menu-description">Includes resumes and review data</span>
                </button>
                <button type="button" onClick={() => { if (backupMenuRef.current) backupMenuRef.current.open = false; backupInputRef.current?.click(); }} disabled={backupBusy} className="backup-menu-item">
                  <span>Import full JSON backup</span><span className="backup-menu-description">Restore resumes and review data</span>
                </button>
                <div className="backup-menu-divider" />
                <button type="button" onClick={() => { if (backupMenuRef.current) backupMenuRef.current.open = false; void exportExcel(); }} disabled={backupBusy} className="backup-menu-item">
                  <span>Export tracker to Excel</span><span className="backup-menu-description">Formatted spreadsheet of applications</span>
                </button>
                <button type="button" onClick={() => { if (backupMenuRef.current) backupMenuRef.current.open = false; excelInputRef.current?.click(); }} disabled={backupBusy} className="backup-menu-item">
                  <span>Import tracker from Excel</span><span className="backup-menu-description">Preview, validate, then update or skip</span>
                </button>
                <p className="backup-menu-note">Excel includes application details only. Use JSON for full restore.</p>
              </div>
            </details>
            <input ref={backupInputRef} type="file" accept=".json,application/json" className="hidden" aria-label="Choose a ResumeIQ backup file" onChange={(event) => void importBackup(event.target.files?.[0])} />
            <input ref={excelInputRef} type="file" accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" className="hidden" aria-label="Choose an Excel application tracker" onChange={(event) => void previewExcel(event.target.files?.[0])} />
          </div>
        </div>
        {(backupProgress || backupError || backupSuccess) && <div className="mb-5 w-full" aria-live="polite">
          {backupProgress && <p role="status" className="rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-sm font-medium text-indigo-800">{backupProgress}</p>}
          {backupError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-800">{backupError}</p>}
          {backupSuccess && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-medium text-emerald-800">{backupSuccess}</p>}
        </div>}
        {analysisTimedOut && (
          <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
            Analysis exceeded the 2-minute limit and was stopped. Your dashboard is ready; you can try again with the resume.
          </p>
        )}
        {!loadingResumes && applications.length > 0 && <div className="mb-6 grid w-full grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            {label: 'Active applications', value: activeCount, tone: 'text-indigo-700'},
            {label: 'Interviews', value: interviewCount, tone: 'text-violet-700'},
            {label: 'Offers', value: offerCount, tone: 'text-emerald-700'},
            {label: 'Follow-ups due', value: followUpCount, tone: followUpCount ? 'text-amber-700' : 'text-slate-700'},
          ].map((metric) => <div key={metric.label} className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{metric.label}</p>
            <p className={`mt-1 text-2xl font-bold ${metric.tone}`}>{metric.value}</p>
          </div>)}
        </div>}
        {!loadingResumes && applications.length > 0 && <div className="mb-5 flex w-full flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row">
          <label className="sr-only" htmlFor="application-search">Search applications</label>
          <input id="application-search" type="search" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Search company, role, or notes" className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100" />
          <label className="sr-only" htmlFor="application-status-filter">Filter by application status</label>
          <select id="application-status-filter" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as 'all' | ApplicationStatus)} className="rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-700 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100">
            <option value="all">All statuses</option>
            <option value="not-tracked">Not tracked</option>
            <option value="preparing">Preparing</option>
            <option value="applied">Applied</option>
            <option value="interviewing">Interviewing</option>
            <option value="offer">Offer</option>
            <option value="rejected">Rejected</option>
            <option value="withdrawn">Withdrawn</option>
          </select>
        </div>}
      </div>
      {dashboardError && (
        <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-red-700">
          <p>{dashboardError}</p>
          <button type="button" className="rounded-lg border border-red-300 px-4 py-2 font-semibold" onClick={() => void loadResumes()}>
            Retry loading reviews
          </button>
        </div>
      )}
      {loadingResumes && (
          <div className="flex flex-col items-center justify-center">
            <img src="/images/resume-scan-2.gif" className="w-[200px]" />
          </div>
      )}

      {!loadingResumes && applications.length > 0 && filteredApplications.length > 0 && <div className="flex w-full max-w-6xl flex-col gap-4">
        {filteredApplications.map((application) => <ApplicationCard key={application.id} application={application} onSave={saveApplication} onDelete={handleDeleteApplication} />)}
      </div>}

      {!loadingResumes && !dashboardError && applications.length > 0 && filteredApplications.length === 0 && <div className="w-full max-w-6xl rounded-2xl border border-slate-200 bg-white p-8 text-center text-slate-600">No applications match your search and filters.</div>}

      {!loadingResumes && !dashboardError && applications.length === 0 && <div className="flex w-full max-w-2xl flex-col items-center gap-4 rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
        <div className="flex size-14 items-center justify-center rounded-2xl bg-indigo-50 text-2xl text-indigo-700" aria-hidden="true">＋</div>
        <h2 className="!text-2xl font-bold text-slate-900">Start tracking your applications</h2>
        <p className="text-slate-600">Upload a resume for a role. We’ll keep the review and future resume versions together here.</p>
        <Link to="/upload" className="primary-button w-fit font-semibold">Add your first application</Link>
      </div>}
    </section>
    {spreadsheetPreview && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-6" onMouseDown={(event) => { if (event.target === event.currentTarget && !backupBusy) setSpreadsheetPreview(null); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="spreadsheet-import-title" className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 p-4 sm:p-6">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-indigo-700">Excel tracker import</p>
            <h2 id="spreadsheet-import-title" className="!mt-1 !text-2xl !font-bold !text-slate-900">Preview before importing</h2>
            <p className="mt-1 max-w-2xl break-all text-sm text-slate-600">{spreadsheetPreview.fileName} · {spreadsheetPreview.rows.length} row{spreadsheetPreview.rows.length === 1 ? '' : 's'}</p>
          </div>
          <button type="button" onClick={() => setSpreadsheetPreview(null)} disabled={backupBusy} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
        </header>
        <div className="grid gap-3 border-b border-slate-200 bg-slate-50 p-4 sm:grid-cols-2 sm:p-5">
          <label className="flex cursor-pointer gap-3 rounded-xl border border-indigo-200 bg-white p-3 text-sm shadow-sm">
            <input type="radio" name="excel-import-mode" checked={spreadsheetImportMode === 'update'} onChange={() => setSpreadsheetImportMode('update')} className="mt-1 size-4 accent-indigo-600" />
            <span><strong className="block text-slate-900">Update matching IDs</strong><span className="text-slate-600">Matching rows update existing records. Blank optional cells keep current values; new rows default to Not tracked.</span></span>
          </label>
          <label className="flex cursor-pointer gap-3 rounded-xl border border-slate-200 bg-white p-3 text-sm shadow-sm">
            <input type="radio" name="excel-import-mode" checked={spreadsheetImportMode === 'skip'} onChange={() => setSpreadsheetImportMode('skip')} className="mt-1 size-4 accent-indigo-600" />
            <span><strong className="block text-slate-900">Skip matching IDs</strong><span className="text-slate-600">Existing records stay as they are; new rows are added.</span></span>
          </label>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <span className="font-semibold text-emerald-700">{spreadsheetPreview.rows.filter((row) => !row.errors.length).length} valid</span>
            <span className={spreadsheetPreview.rows.some((row) => row.errors.length) ? 'font-semibold text-rose-700' : 'text-slate-500'}>{spreadsheetPreview.rows.filter((row) => row.errors.length).length} invalid</span>
            <span className="text-slate-600">{spreadsheetPreview.rows.filter((row) => !row.errors.length && row.id && applications.some((application) => application.id === row.id)).length} matching records</span>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[760px] border-collapse text-left text-sm">
              <thead className="sticky top-0 bg-slate-100 text-xs uppercase tracking-wide text-slate-600"><tr><th className="p-3">Row</th><th className="p-3">Company / role</th><th className="p-3">Status</th><th className="p-3">Dates</th><th className="p-3">Validation</th></tr></thead>
              <tbody>{spreadsheetPreview.rows.map((row) => <tr key={`${row.rowNumber}-${row.id || row.companyName}`} className="border-t border-slate-100 align-top">
                <td className="p-3 text-slate-500">{row.rowNumber}</td>
                <td className="p-3"><p className="font-semibold text-slate-900">{row.companyName || 'Company missing'}</p><p className="text-slate-600">{row.jobTitle || 'Role missing'}</p><p className="mt-1 max-w-[18rem] truncate text-xs text-slate-400">{row.id ? `ID ${row.id}` : 'New tracker entry'}</p></td>
                <td className="p-3">{row.status?.replace('-', ' ') || 'Not specified'}</td>
                <td className="p-3 text-xs text-slate-600">Applied: {row.appliedDate || '—'}<br />Follow-up: {row.followUpDate || '—'}</td>
                <td className="p-3">{row.errors.length ? <ul className="space-y-1 text-xs text-rose-700">{row.errors.map((error) => <li key={error}>{error}</li>)}</ul> : <span className="font-medium text-emerald-700">Ready</span>}</td>
              </tr>)}</tbody>
            </table>
          </div>
          {backupError && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{backupError}</p>}
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white p-4 sm:p-5">
          <p className="text-xs text-slate-500">This only imports tracker fields. It does not restore resume PDFs or AI reviews.</p>
          <button type="button" onClick={() => void importExcelRows()} disabled={backupBusy || !spreadsheetPreview.rows.some((row) => !row.errors.length)} className="rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50">
            {backupBusy ? (backupProgress || 'Importing…') : `Import ${spreadsheetPreview.rows.filter((row) => !row.errors.length).length} valid row${spreadsheetPreview.rows.filter((row) => !row.errors.length).length === 1 ? '' : 's'}`}
          </button>
        </footer>
      </section>
    </div>}
  </main>
}
