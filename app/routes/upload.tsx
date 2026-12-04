import {type FormEvent, useEffect, useState} from 'react'
import Navbar from "~/components/Navbar";
import FileUploader from "~/components/FileUploader";
import {usePuterStore} from "~/lib/puter";
import {useNavigate, useSearchParams} from "react-router";
import {convertPdfToImage, extractPdfPages} from "~/lib/pdf2image";
import {prepareInstructions} from "~/constants";
import {generateUUID, normalizeResumeText} from "~/lib/utils";
//import {prepareInstructions} from "../../constants";

const parseFeedback = (content: unknown, resumePages: string[]): Feedback => {
    const text = typeof content === 'string'
        ? content
        : Array.isArray(content) && typeof content[0]?.text === 'string'
            ? content[0].text
            : '';
    if (!text.trim()) throw new Error('The analysis returned an empty response. Please try again.');

    const unfenced = text.trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, '')
        .trim();
    const start = unfenced.indexOf('{');
    const end = unfenced.lastIndexOf('}');
    if (start < 0 || end < start) throw new Error('The analysis response was not valid JSON. Please try again.');

    try {
        const parsed = JSON.parse(unfenced.slice(start, end + 1)) as Feedback;
        if (!parsed || typeof parsed !== 'object') throw new Error('Feedback must be a JSON object.');
        const normalizedPages = resumePages.map(normalizeResumeText);
        const findPage = (excerpt: string, preferredPage: number) => {
            const normalizedExcerpt = normalizeResumeText(excerpt);
            if (!normalizedExcerpt || !normalizedPages.length) return -1;
            const preferredIndex = preferredPage - 1;
            if (preferredIndex >= 0 && preferredIndex < normalizedPages.length && normalizedPages[preferredIndex].includes(normalizedExcerpt)) {
                return preferredIndex;
            }
            return normalizedPages.findIndex((pageText) => pageText.includes(normalizedExcerpt));
        };

        parsed.bulletRewrites = resumePages.length && Array.isArray(parsed.bulletRewrites)
            ? parsed.bulletRewrites.flatMap((item, index) => {
                if (typeof item.original !== 'string' || typeof item.rewrite !== 'string' || typeof item.explanation !== 'string') return [];
                const original = item.original.trim();
                const normalizedOriginal = normalizeResumeText(original);
                if (!normalizedOriginal || !normalizedPages.some((pageText) => pageText.includes(normalizedOriginal))) return [];
                const sourcePageIndex = normalizedPages.findIndex((pageText) => pageText.includes(normalizedOriginal));
                if (sourcePageIndex < 0) return [];
                // Preserve the AI's source excerpt after normalized verification. Raw PDF text
                // may contain extraction line breaks/hyphens, so substring slicing is unreliable.
                return [{ ...item, id: `rewrite-${index}`, page: sourcePageIndex + 1, original }];
            })
            : [];
        const highlights = resumePages.length && Array.isArray(parsed.resumeHighlights)
            ? parsed.resumeHighlights.flatMap((item, index) => {
                if (!item || typeof item.excerpt !== 'string' || typeof item.suggestedChange !== 'string' || typeof item.reason !== 'string') return [];
                const pageIndex = findPage(item.excerpt, Number(item.page));
                if (pageIndex < 0) return [];
                const linkedRewrite = parsed.bulletRewrites?.find((rewrite) => normalizeResumeText(rewrite.original) === normalizeResumeText(item.excerpt));
                return [{ ...item, id: `resume-highlight-${index + 1}`, page: pageIndex + 1, rewriteId: linkedRewrite?.id, exampleRewrite: typeof item.exampleRewrite === 'string' ? item.exampleRewrite : linkedRewrite?.rewrite }];
            })
            : [];
        parsed.resumeHighlights = highlights;
        (parsed.bulletRewrites || []).forEach((rewrite, index) => {
            if (highlights.some((highlight) => highlight.rewriteId === rewrite.id)) return;
            highlights.push({ id: `rewrite-highlight-${index + 1}`, page: rewrite.page || 1, excerpt: rewrite.original, suggestedChange: rewrite.explanation, reason: rewrite.explanation, rewriteId: rewrite.id, exampleRewrite: rewrite.rewrite });
        });
        return parsed;
    } catch {
        throw new Error('The analysis response could not be read. Please try again.');
    }
};

const ANALYSIS_TIMEOUT_MS = 2 * 60 * 1000;
const JOB_IMPORT_TIMEOUT_MS = 15_000;
const JOB_DETAIL_PLACEHOLDERS = new Set(['asd', 'asdf', 'test', 'testing', 'xxx', 'n a', 'na', 'none', 'unknown', 'tbd', 'job title', 'job description', 'lorem ipsum']);
const COMPANY_NAME_PLACEHOLDERS = new Set([...JOB_DETAIL_PLACEHOLDERS, 'company', 'company name', 'employer', 'qwerty', 'qwertyuiop', 'zxcv', 'abc']);

const validateTargetJobDetails = (companyName: string, jobTitle: string, jobDescription: string) => {
    const company = companyName.trim();
    const title = jobTitle.trim();
    const description = jobDescription.trim();
    const normalizedCompany = company.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const normalizedTitle = title.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const normalizedDescription = description.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const words = normalizedDescription.split(/\s+/).filter(Boolean);
    const compactCompany = normalizedCompany.replace(/\s/g, '');
    const companyLooksLikeKeyboardMash = ['asdf', 'asdfgh', 'asdfghjkl', 'qwerty', 'qwertyuiop', 'zxcv', 'zxcvbnm'].includes(compactCompany);
    const companyNameError = !company
        ? 'Enter the company or organization name for this application.'
        : company.length < 2 || COMPANY_NAME_PLACEHOLDERS.has(normalizedCompany) || companyLooksLikeKeyboardMash
            ? 'Enter the actual company or organization name, not a placeholder.'
            : '';
    const jobTitleError = !title
        ? 'Enter the target job title to assess your resume against the role.'
        : title.length < 2 || JOB_DETAIL_PLACEHOLDERS.has(normalizedTitle)
            ? 'Enter the actual job title, not a placeholder.'
            : '';
    const jobDescriptionError = !description
        ? 'Add the target job description to calculate a meaningful ATS match.'
        : description.length < 40
            ? 'This looks too short. Paste more of the listing (at least 40 characters).'
            : words.length < 6 || new Set(words).size < 4 || JOB_DETAIL_PLACEHOLDERS.has(normalizedDescription)
                ? 'This looks incomplete. Add the main responsibilities and requirements from the listing.'
                : '';
    return {companyNameError, jobTitleError, jobDescriptionError};
};

const cleanImportedText = (value: string) => {
    const document = new DOMParser().parseFromString(value, 'text/html');
    return (document.body.textContent || value).replace(/\s+/g, ' ').trim();
};

const extractJobPosting = (html: string, options: { strict?: boolean } = {}) => {
    const document = new DOMParser().parseFromString(html, 'text/html');
    const readJobPosting = (value: unknown): Record<string, unknown> | undefined => {
        if (Array.isArray(value)) return value.map(readJobPosting).find((item) => item?.['@type'] === 'JobPosting');
        if (!value || typeof value !== 'object') return undefined;
        const item = value as Record<string, unknown>;
        if (String(item['@type']).split(/\s+/).includes('JobPosting')) return item;
        if (Array.isArray(item['@graph'])) return readJobPosting(item['@graph']);
        return undefined;
    };
    let posting: Record<string, unknown> | undefined;
    for (const script of Array.from(document.querySelectorAll('script[type="application/ld+json"]'))) {
        try { posting = readJobPosting(JSON.parse(script.textContent || '')); } catch { /* Ignore malformed structured data. */ }
        if (posting) break;
    }
    const meta = (selectors: string[]) => {
        for (const selector of selectors) {
            const content = document.querySelector<HTMLMetaElement>(selector)?.content?.trim();
            if (content) return content;
        }
        return '';
    };
    const organization = posting?.hiringOrganization;
    const company = typeof organization === 'string' ? organization
        : organization && typeof organization === 'object' ? String((organization as Record<string, unknown>).name || '') : '';
    const title = typeof posting?.title === 'string' ? posting.title : '';
    const description = typeof posting?.description === 'string' ? cleanImportedText(posting.description) : '';
    const pageTitle = meta(['meta[property="og:title"]', 'meta[name="twitter:title"]']) || document.title || '';
    if (options.strict) {
        const descriptionNode = document.querySelector('.show-more-less-html__markup, .jobs-description__content, .description__text, section.description');
        const linkedinDescription = descriptionNode
            ? (((descriptionNode as HTMLElement).innerText || descriptionNode.textContent || '').replace(/\s+/g, ' ').trim())
            : '';
        const titleNode = document.querySelector('.top-card-layout__title, .topcard__title, h1');
        const companyNode = document.querySelector('.top-card-layout__entity-info a, .topcard__org-name-link, .topcard__flavor--black-link');
        const cleanedTitle = (title || (titleNode?.textContent || '') || pageTitle).replace(/\s*[|·-]\s*LinkedIn\s*$/i, '').trim();
        return {
            company: company || (companyNode?.textContent || '').trim(),
            title: cleanedTitle,
            // Do not fall back to the full LinkedIn page: that includes recommendations and other jobs.
            description: description || linkedinDescription,
        };
    }
    const main = document.querySelector('main, article, [role="main"]') || document.body;
    main.querySelectorAll('script,style,noscript,svg,nav,footer,header,button,form').forEach((node) => node.remove());
    const pageText = ((main as HTMLElement).innerText || main.textContent || '').replace(/\s+/g, ' ').trim();
    return {
        company: company || meta(['meta[property="og:site_name"]']),
        title: title || pageTitle,
        description: description || pageText.slice(0, 12_000),
    };
};

const validateJobUrl = (value: string) => {
    let url: URL;
    try { url = new URL(value); } catch { throw new Error('Enter a complete job listing URL, including https://.'); }
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) {
        throw new Error('Use a public http or https job listing URL.');
    }
    const host = url.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.localhost') || host === '::1' || /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) {
        throw new Error('That address does not look like a public job listing.');
    }
    return url.toString();
};

const readJobPage = async (url: string) => {
    const response = await window.puter.net.fetch(url, { redirect: 'follow' });
    if (!response.ok) throw new Error(`The job page could not be read (HTTP ${response.status}). It may require a sign-in or block automated access.`);
    const declaredLength = Number(response.headers.get('content-length') || 0);
    if (declaredLength > 3_000_000) throw new Error('This job page is too large to import. Please paste its description manually.');
    if (!response.body) return response.text();
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let totalBytes = 0;
    let html = '';
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > 3_000_000) {
            await reader.cancel();
            throw new Error('This job page is too large to import. Please paste its description manually.');
        }
        html += decoder.decode(value, { stream: true });
    }
    return html + decoder.decode();
};

const readMyCareersFutureJob = async (url: string) => {
    const pageUrl = new URL(url);
    const jobId = pageUrl.pathname.match(/([a-f\d]{32})\/?$/i)?.[1];
    if (!jobId) throw new Error('This MyCareersFuture URL does not include a valid job ID. Copy the link directly from the job listing.');
    const response = await window.puter.net.fetch(`https://api.mycareersfuture.gov.sg/v2/jobs/${jobId}`);
    if (!response.ok) throw new Error(`MyCareersFuture could not return this job (HTTP ${response.status}). The listing may have expired.`);
    const job = await response.json() as {
        title?: unknown;
        description?: unknown;
        postedCompany?: { name?: unknown };
    };
    return {
        title: typeof job.title === 'string' ? job.title.trim() : '',
        company: typeof job.postedCompany?.name === 'string' ? job.postedCompany.name.trim() : '',
        description: typeof job.description === 'string' ? cleanImportedText(job.description) : '',
    };
};

const getErrorCode = (error: unknown) => {
    if (!error || typeof error !== 'object') return '';
    const value = error as { code?: unknown; error?: { code?: unknown } };
    return typeof value.code === 'string' ? value.code
        : typeof value.error?.code === 'string' ? value.error.code : '';
};

const analyzeWithTimeout = (request: Promise<AIResponse | undefined>) => {
    let timeoutId: number | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timeoutId = window.setTimeout(() => {
            const error = new Error('Analysis took longer than 2 minutes. Returning you to your dashboard.');
            Object.assign(error, { code: 'analysis_timeout' });
            reject(error);
        }, ANALYSIS_TIMEOUT_MS);
    });
    return Promise.race([request, timeout]).finally(() => window.clearTimeout(timeoutId));
};


const Upload = () => {
    const { auth, isLoading, fs, ai, kv } = usePuterStore();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const reviseId = searchParams.get('revise');
    const trackerApplicationId = searchParams.get('application');

    const [isProcessing, setIsProcessing] = useState(false);
    const [statusText, setStatusText] = useState('');
    const [analysisError, setAnalysisError] = useState('');
    const [companyNameError, setCompanyNameError] = useState('');
    const [jobTitleError, setJobTitleError] = useState('');
    const [jobDescriptionError, setJobDescriptionError] = useState('');
    const [applicationContextLoading, setApplicationContextLoading] = useState(false);
    const [applicationContextLoadError, setApplicationContextLoadError] = useState(false);
    const [quotaMessage, setQuotaMessage] = useState('');
    const [quotaBlocked, setQuotaBlocked] = useState(false);
    const [file, setFile] = useState<File | null>(null);
    const [companyName, setCompanyName] = useState('');
    const [jobTitle, setJobTitle] = useState('');
    const [jobDescription, setJobDescription] = useState('');
    const [jobUrl, setJobUrl] = useState('');
    const [isImportingJob, setIsImportingJob] = useState(false);
    const [jobImportMessage, setJobImportMessage] = useState('');
    const [jobImportError, setJobImportError] = useState('');
    const [versionGroupId, setVersionGroupId] = useState<string | undefined>();
    const [versionNumber, setVersionNumber] = useState(1);

    useEffect(() => {
        const userId = auth.user?.uuid;
        if (!userId) return;
        const code = sessionStorage.getItem(`puter-limit:${userId}`);
        if (code === 'storage_limit_reached') {
            setQuotaMessage('Your Puter storage limit has been reached. Delete files from your Puter storage or review your plan before uploading another resume.');
            setQuotaBlocked(true);
        } else if (code === 'insufficient_funds' || code === 'subscription_required') {
            setQuotaMessage('Your Puter AI usage limit has been reached, so new resumes cannot be analyzed right now. Check your Puter account usage or plan before trying again.');
            setQuotaBlocked(true);
        }
    }, [auth.user?.uuid]);

    useEffect(() => {
        if (!reviseId) return;
        const loadPreviousVersion = async () => {
            const stored = await kv.get(`resume:${reviseId}`);
            if (!stored) return;
            const previous = JSON.parse(stored) as Resume;
            setCompanyName(previous.companyName || '');
            setJobTitle(previous.jobTitle || '');
            setJobDescription(previous.jobDescription || '');
            const priorApplicationId = previous.applicationId || previous.versionGroupId || previous.id;
            const priorApplication = await kv.get(`application:${priorApplicationId}`);
            setJobUrl(priorApplication ? (JSON.parse(priorApplication) as TrackedApplication).jobUrl || '' : '');
            setVersionGroupId(previous.versionGroupId || previous.id);
            const storedVersions = await kv.list('resume:*', true) as KVItem[] | undefined;
            const groupId = previous.versionGroupId || previous.id;
            const previousVersions = (storedVersions || [])
                .map((item) => JSON.parse(item.value) as Resume)
                .filter((item) => (item.versionGroupId || item.id) === groupId);
            setVersionNumber(Math.max(1, ...previousVersions.map((item) => item.versionNumber || 1)) + 1);
        };
        loadPreviousVersion();
    }, [reviseId, kv]);

    useEffect(() => {
        if (!trackerApplicationId || reviseId) return;
        let active = true;
        const loadApplication = async () => {
            setApplicationContextLoading(true);
            setApplicationContextLoadError(false);
            try {
                const stored = await kv.get(`application:${trackerApplicationId}`);
                if (!stored) throw new Error('This application could not be found. Return to your dashboard and try again.');
                const application = JSON.parse(stored) as TrackedApplication;
                if (active) {
                    setVersionGroupId(application.id || trackerApplicationId);
                    setVersionNumber(1);
                    setCompanyName(application.companyName || '');
                    setJobTitle(application.jobTitle || '');
                    setJobUrl(application.jobUrl || '');
                }
            } catch {
                if (active) {
                    setApplicationContextLoadError(true);
                    setAnalysisError('Could not load this application. Return to your dashboard and try again.');
                }
            } finally {
                if (active) setApplicationContextLoading(false);
            }
        };
        void loadApplication();
        return () => { active = false; };
    }, [trackerApplicationId, reviseId, kv]);

    const handleFileSelect = (file: File | null) => {
        setFile(file)
    }

    const handleImportJob = async () => {
        setIsImportingJob(true);
        setJobImportError('');
        setJobImportMessage('');
        let timeoutId: number | undefined;
        try {
            const url = validateJobUrl(jobUrl.trim());
            const pageUrl = new URL(url);
            const isMyCareersFuture = pageUrl.hostname === 'mycareersfuture.gov.sg' || pageUrl.hostname.endsWith('.mycareersfuture.gov.sg');
            const isLinkedIn = pageUrl.hostname === 'linkedin.com' || pageUrl.hostname.endsWith('.linkedin.com');
            const importDetails = async () => isMyCareersFuture
                ? readMyCareersFutureJob(url)
                : extractJobPosting(await readJobPage(url), { strict: isLinkedIn });
            const imported = await Promise.race([
                importDetails(),
                new Promise<never>((_, reject) => { timeoutId = window.setTimeout(() => reject(new Error('The job page took too long to respond. Try pasting the description instead.')), JOB_IMPORT_TIMEOUT_MS); }),
            ]);
            if (imported.company) { setCompanyName(imported.company); setCompanyNameError(''); }
            if (imported.title) { setJobTitle(imported.title); setJobTitleError(''); }
            if (isLinkedIn && !imported.description) {
                throw new Error('LinkedIn did not provide the job description in its public page response. The title and company were imported when available; paste the description manually to avoid including unrelated job recommendations.');
            }
            if (!imported.title && !imported.company && !imported.description) throw new Error('We could not find job details on this page. Paste the description manually.');
            if (imported.description) { setJobDescription(imported.description); setJobDescriptionError(''); }
            setJobImportMessage('Details imported. Review and edit them before analyzing your resume, as they may be incomplete or inaccurate.');
        } catch (error) {
            setJobImportError(error instanceof Error ? error.message : 'Could not import this job listing. Paste the details manually.');
        } finally {
            window.clearTimeout(timeoutId);
            setIsImportingJob(false);
        }
    };

    const handleAnalyze = async ({ companyName, jobTitle, jobDescription, file }: { companyName: string, jobTitle: string, jobDescription: string, file: File  }) => {
        setIsProcessing(true);
        setAnalysisError('');

        let uploadedFilePath: string | undefined;
        let uploadedImagePath: string | undefined;
        try {
        setStatusText('Reading the PDF...');
        let resumePages: string[];
        try {
            resumePages = await extractPdfPages(file);
        } catch {
            throw new Error('Could not read text from this PDF. It may be damaged or password-protected; try exporting an unlocked PDF and uploading it again.');
        }
        setStatusText('Uploading the file...');
        const uploadedFile = await fs.upload([file]);  // fs(file storage) comes from usePuterStore
        if(!uploadedFile) throw new Error('Failed to upload the PDF. Please try again.');
        uploadedFilePath = uploadedFile.path;

        setStatusText('Converting to image...');
        const imageFile = await convertPdfToImage(file);
        if(!imageFile.file) throw new Error('Could not read this PDF. It may be damaged or password-protected. Try exporting an unlocked PDF and uploading it again.');

        setStatusText('Uploading the image...');
        const uploadedImage = await fs.upload([imageFile.file]);
        if(!uploadedImage) throw new Error('Failed to upload the resume preview. Please try again.');
        uploadedImagePath = uploadedImage.path;

        setStatusText('Preparing data...');
        const uuid = generateUUID();
        const applicationId = versionGroupId || uuid;
        const data = {
            id: uuid,
            resumePath: uploadedFile.path,
            originalFileName: file.name,
            imagePath: uploadedImage.path,
            companyName, jobTitle, jobDescription,
            jobUrl: jobUrl.trim() || undefined,
            feedback: {} as Feedback,
            createdAt: new Date().toISOString(),
            versionGroupId: applicationId,
            applicationId,
            versionNumber,
            resumeText: resumePages,
        }
        setStatusText('Analyzing...');

        const feedback = await analyzeWithTimeout(ai.feedback(
            uploadedFile.path,
            prepareInstructions({ jobTitle, jobDescription, resumePages })
        ));
        if (!feedback) throw new Error('The AI analysis failed. Please try again.');

        data.feedback = parseFeedback(feedback.message?.content, resumePages);
        const saved = await kv.set(`resume:${uuid}`, JSON.stringify(data));
        if (!saved) throw new Error('Analysis completed, but the review could not be saved. Please try again.');
        try {
            const existingApplication = await kv.get(`application:${applicationId}`);
            const application = existingApplication
                ? JSON.parse(existingApplication) as TrackedApplication
                : {
                    id: applicationId,
                    companyName,
                    jobTitle,
                    status: reviseId ? 'not-tracked' : 'preparing',
                    createdAt: data.createdAt,
                } satisfies TrackedApplication;
            application.companyName = companyName || application.companyName;
            application.jobTitle = jobTitle || application.jobTitle;
            application.jobUrl = jobUrl.trim() || application.jobUrl;
            application.updatedAt = new Date().toISOString();
            await kv.set(`application:${applicationId}`, JSON.stringify(application));
        } catch (trackerError) {
            // The resume review is still usable; the dashboard can create tracker
            // metadata when the user first edits its application status.
            console.warn('Could not initialize application tracking metadata:', trackerError);
        }
        setStatusText('Analysis completed, redirecting...');
        navigate(`/resume/${uuid}`);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Analysis failed. Please try again.';
            const code = getErrorCode(error);
            if (uploadedImagePath) await fs.delete(uploadedImagePath).catch(() => undefined);
            if (uploadedFilePath) await fs.delete(uploadedFilePath).catch(() => undefined);

            if (code === 'analysis_timeout') {
                sessionStorage.setItem('resume-analysis-timeout', '1');
                navigate('/');
            } else if (code === 'insufficient_funds' || code === 'subscription_required' || code === 'storage_limit_reached') {
                const message = code === 'storage_limit_reached'
                    ? 'Your Puter storage limit has been reached. Delete files from your Puter storage or review your plan before uploading another resume.'
                    : 'Your Puter AI usage limit has been reached, so new resumes cannot be analyzed right now. Check your Puter account usage or plan before trying again.';
                setQuotaMessage(message);
                setQuotaBlocked(true);
                if (auth.user?.uuid) sessionStorage.setItem(`puter-limit:${auth.user.uuid}`, code);
                setAnalysisError(message);
            } else if (code === 'too_many_requests') {
                setAnalysisError('Puter is temporarily rate limiting requests. Please wait a moment, then try again.');
            } else {
                setAnalysisError(message);
            }
        } finally {
            setIsProcessing(false);
        }
    }

    const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (applicationContextLoading || applicationContextLoadError || (trackerApplicationId && !versionGroupId)) {
            setAnalysisError('This application is still loading or could not be opened. Return to your dashboard and try again.');
            return;
        }
        const form = e.currentTarget.closest('form');
        if(!form) return;
        const formData = new FormData(form);

        const companyName = (formData.get('company-name') as string || '').trim();
        const jobTitle = (formData.get('job-title') as string || '').trim();
        const jobDescription = (formData.get('job-description') as string || '').trim();

        const detailsErrors = validateTargetJobDetails(companyName, jobTitle, jobDescription);
        setCompanyNameError(detailsErrors.companyNameError);
        setJobTitleError(detailsErrors.jobTitleError);
        setJobDescriptionError(detailsErrors.jobDescriptionError);
        if (detailsErrors.companyNameError || detailsErrors.jobTitleError || detailsErrors.jobDescriptionError) {
            setAnalysisError('');
            return;
        }
        if (!file) {
            setAnalysisError('Upload your resume PDF before starting the analysis.');
            return;
        }
        void handleAnalyze({ companyName, jobTitle, jobDescription, file });
    }

    return (
        <main className="bg-[url('/images/bg-main.svg')] bg-cover">
            <Navbar />

            <section className="main-section">
                <div className="page-heading py-16">
                    {/*<h1>Smart feedback for your dream job</h1>*/}
                    {isProcessing ? (
                        <>
                            <h2>{statusText}</h2>
                            <img src="/images/resume-scan.gif" className="w-full" />
                        </>
                    ) : (
                        <>
                            <h2>{reviseId ? `Upload version ${versionNumber} for another review` : trackerApplicationId ? 'Upload a resume for this application' : ' See how well your resume matches the job you want!'}</h2>
                            {/*<p className="max-w-3xl text-base leading-relaxed text-slate-600">*/}
                            {/*    Upload your resume and add the target job details to get an ATS score and tailored feedback! The job listing URL is an optional shortcut that can fill in the company, title, and description for you.*/}
                            {/*</p>*/}
                        </>
                    )}
                    {analysisError && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-700">{analysisError}</p>}
                    {!isProcessing && (
                        <form id="upload-form" onSubmit={handleSubmit} className="flex flex-col gap-4 mt-8">
                            <div className="form-div">
                                <label htmlFor="job-url">Job Listing URL <span className="font-normal text-slate-500">(optional)</span></label>
                                <div className="flex w-full min-w-0 items-stretch gap-2">
                                    <input type="url" name="job-url" id="job-url" placeholder="https://…" value={jobUrl} onChange={(event) => { setJobUrl(event.target.value); setJobImportMessage(''); setJobImportError(''); }} className="min-w-0 flex-1" />
                                    <button type="button" onClick={() => void handleImportJob()} disabled={isImportingJob || !jobUrl.trim()} className="shrink-0 whitespace-nowrap rounded-xl border border-indigo-200 bg-white px-3 py-3 text-sm font-semibold text-indigo-700 hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-50 sm:px-4">
                                        {isImportingJob ? 'Importing…' : 'Import job details'}
                                    </button>
                                </div>
                                <p className="text-sm text-slate-500">Optional shortcut: import the company, job title, and description from a public listing.</p>
                                {jobImportMessage && <p role="status" className="text-sm font-medium text-emerald-700">{jobImportMessage}</p>}
                                {jobImportError && <p role="alert" className="text-sm font-medium text-rose-700">{jobImportError}</p>}
                            </div>
                            <div className="form-div">
                                <label htmlFor="company-name">Company Name</label>
                                <input type="text" name="company-name" placeholder="Company Name" id="company-name" value={companyName} aria-invalid={!!companyNameError} aria-describedby={companyNameError ? 'company-name-error' : undefined} onChange={(event) => { setCompanyName(event.target.value); setCompanyNameError(''); setAnalysisError(''); }} />
                                {companyNameError && <p id="company-name-error" role="alert" className="text-sm font-medium text-rose-700">{companyNameError}</p>}
                            </div>
                            <div className="form-div">
                                <label htmlFor="job-title">Job Title</label>
                                <input type="text" name="job-title" placeholder="Job Title" id="job-title" value={jobTitle} aria-invalid={!!jobTitleError} aria-describedby={jobTitleError ? 'job-title-error' : undefined} onChange={(event) => { setJobTitle(event.target.value); setJobTitleError(''); setAnalysisError(''); }} />
                                {jobTitleError && <p id="job-title-error" role="alert" className="text-sm font-medium text-rose-700">{jobTitleError}</p>}
                            </div>
                            <div className="form-div">
                                <label htmlFor="job-description">Job Description</label>
                                <textarea rows={10} name="job-description" placeholder="Job Description" id="job-description" value={jobDescription} aria-invalid={!!jobDescriptionError} aria-describedby={jobDescriptionError ? 'job-description-error' : undefined} onChange={(event) => { setJobDescription(event.target.value); setJobDescriptionError(''); setAnalysisError(''); }} className="min-h-[240px] resize-y max-sm:min-h-[200px]" />
                                {jobDescriptionError && <p id="job-description-error" role="alert" className="text-sm font-medium text-rose-700">{jobDescriptionError}</p>}
                            </div>

                            <div className="form-div">
                                <label htmlFor="uploader">Upload Resume</label>
                                <FileUploader file={file} onFileSelect={handleFileSelect} />
                            </div>

                            {quotaMessage && (
                                <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
                                    <p>{quotaMessage} You may not need a new account: Puter documents storage deletion, monthly credit reset, and plan changes as ways to address these limits.</p>
                                    <button
                                        type="button"
                                        className="mt-3 rounded-lg border border-amber-400 px-3 py-1.5 text-sm font-semibold hover:bg-amber-100"
                                        onClick={() => {
                                            if (auth.user?.uuid) sessionStorage.removeItem(`puter-limit:${auth.user.uuid}`);
                                            setQuotaMessage('');
                                            setQuotaBlocked(false);
                                            setAnalysisError('');
                                        }}
                                    >
                                        I’ve resolved this — try again
                                    </button>
                                </div>
                            )}
                            <button className="primary-button disabled:cursor-not-allowed disabled:opacity-50" type="submit" disabled={quotaBlocked || !file || applicationContextLoading || applicationContextLoadError}>
                                {quotaBlocked ? 'Usage limit reached' : applicationContextLoading ? 'Loading application…' : 'Analyze Resume'}
                            </button>
                        </form>
                    )}
                </div>
            </section>
        </main>
    )
}
export default Upload
