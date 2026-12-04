const BACKUP_FORMAT = 'resumeiq-backup';
const BACKUP_VERSION = 1;
const MAX_BACKUP_SIZE = 200 * 1024 * 1024;

interface BackupFile {
    path: string;
    name: string;
    type: string;
    base64: string;
}

interface ResumeBackup {
    format: typeof BACKUP_FORMAT;
    version: number;
    exportedAt: string;
    resumes: Resume[];
    applications: TrackedApplication[];
    files: BackupFile[];
}

interface BackupStore {
    kv: {
        list: (pattern: string, returnValues?: boolean) => Promise<string[] | KVItem[] | undefined>;
        get: (key: string) => Promise<string | null | undefined>;
        set: (key: string, value: string) => Promise<boolean | undefined>;
        del: (key: string) => Promise<boolean | undefined>;
    };
    fs: {
        read: (path: string) => Promise<Blob | undefined>;
        upload: (files: File[] | Blob[]) => Promise<FSItem | undefined>;
        delete: (path: string) => Promise<void>;
    };
}

const parseItems = <T,>(items: string[] | KVItem[] | undefined): T[] =>
    (items || []).map((item) => JSON.parse(typeof item === 'string' ? item : item.value) as T);

const blobToBase64 = async (blob: Blob) => {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    return btoa(binary);
};

const base64ToBytes = (base64: string) => {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
};

const basename = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() || 'resume-file';

export async function createResumeBackup(store: BackupStore) {
    const [resumeItems, applicationItems] = await Promise.all([
        store.kv.list('resume:*', true),
        store.kv.list('application:*', true),
    ]);
    const resumes = parseItems<Resume>(resumeItems);
    const applications = parseItems<TrackedApplication>(applicationItems);
    const paths = [...new Set(resumes.flatMap((resume) => [resume.resumePath, resume.imagePath]).filter((path): path is string => typeof path === 'string' && !!path))];
    let totalBytes = 0;
    const files: BackupFile[] = [];

    for (const path of paths) {
        const blob = await store.fs.read(path);
        if (!blob) throw new Error(`Could not read “${basename(path)}” from this account. The backup was not created.`);
        totalBytes += blob.size;
        if (totalBytes > MAX_BACKUP_SIZE) throw new Error('This backup is larger than 200 MB. Delete old resume versions or export fewer files before trying again.');
        const name = basename(path);
        const type = blob.type || (name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');
        files.push({path, name, type, base64: await blobToBase64(blob)});
    }

    const backup: ResumeBackup = {
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        exportedAt: new Date().toISOString(),
        resumes,
        applications,
        files,
    };
    const json = JSON.stringify(backup);
    if (new Blob([json]).size > MAX_BACKUP_SIZE) throw new Error('The backup file would exceed 200 MB. Delete old resume versions or export fewer files before trying again.');
    return new Blob([json], {type: 'application/json'});
}

export async function importResumeBackup(
    file: File,
    store: BackupStore,
    onProgress?: (message: string) => void,
) {
    if (file.size > MAX_BACKUP_SIZE) throw new Error('This backup is larger than 200 MB and cannot be imported.');
    let backup: ResumeBackup;
    try {
        const parsed = JSON.parse(await file.text()) as Partial<ResumeBackup>;
        if (parsed.format !== BACKUP_FORMAT || parsed.version !== BACKUP_VERSION
            || !Array.isArray(parsed.resumes) || !Array.isArray(parsed.applications) || !Array.isArray(parsed.files)) {
            throw new Error('This is not a supported backup file.');
        }
        backup = parsed as ResumeBackup;
    } catch (error) {
        if (error instanceof Error && error.message === 'This is not a supported backup file.') throw error;
        throw new Error('The backup file is invalid or damaged.');
    }

    const fileByOldPath = new Map<string, BackupFile>();
    for (const backupFile of backup.files) {
        if (!backupFile || typeof backupFile.path !== 'string' || typeof backupFile.base64 !== 'string' || typeof backupFile.name !== 'string') {
            throw new Error('The backup contains an invalid file entry.');
        }
        fileByOldPath.set(backupFile.path, backupFile);
    }
    for (const resume of backup.resumes) {
        if (!resume || typeof resume.id !== 'string' || typeof resume.resumePath !== 'string' || typeof resume.imagePath !== 'string') {
            throw new Error('The backup contains an invalid resume record.');
        }
        if (!fileByOldPath.has(resume.resumePath) || !fileByOldPath.has(resume.imagePath)) {
            throw new Error(`The backup is missing a PDF or preview file for resume ${resume.id}.`);
        }
    }
    for (const application of backup.applications) {
        if (!application || typeof application.id !== 'string') throw new Error('The backup contains an invalid application record.');
    }

    const [existingResumeItems, existingApplicationItems] = await Promise.all([
        store.kv.list('resume:*', true),
        store.kv.list('application:*', true),
    ]);
    const existingResumeIds = new Set(parseItems<Resume>(existingResumeItems).map((resume) => resume.id));
    const existingApplicationIds = new Set(parseItems<TrackedApplication>(existingApplicationItems).map((application) => application.id));
    const resumesToImport = backup.resumes.filter((resume) => !existingResumeIds.has(resume.id));
    const applicationsToImport = backup.applications.filter((application) => !existingApplicationIds.has(application.id));
    const skippedResumeCount = backup.resumes.length - resumesToImport.length;
    const skippedApplicationCount = backup.applications.length - applicationsToImport.length;
    const requiredPaths = new Set(resumesToImport.flatMap((resume) => [resume.resumePath, resume.imagePath]));
    const filesToImport = [...requiredPaths].map((path) => fileByOldPath.get(path)!).filter(Boolean);

    const uploadedPaths: string[] = [];
    const writtenKeys: string[] = [];
    const newPathByOldPath = new Map<string, string>();
    try {
        for (let index = 0; index < filesToImport.length; index += 1) {
            const backupFile = filesToImport[index];
            onProgress?.(`Restoring files (${index + 1} of ${filesToImport.length})…`);
            const bytes = base64ToBytes(backupFile.base64);
            const localFile = new File([bytes], backupFile.name, {type: backupFile.type || 'application/octet-stream'});
            const uploaded = await store.fs.upload([localFile]);
            if (!uploaded?.path) throw new Error(`Could not upload “${backupFile.name}” to this account.`);
            uploadedPaths.push(uploaded.path);
            newPathByOldPath.set(backupFile.path, uploaded.path);
        }

        const resumes = resumesToImport.map((resume) => {
            const groupId = resume.applicationId || resume.versionGroupId || resume.id;
            return {
                ...resume,
                applicationId: groupId,
                versionGroupId: groupId,
                resumePath: newPathByOldPath.get(resume.resumePath)!,
                imagePath: newPathByOldPath.get(resume.imagePath)!,
            };
        });

        const entries = [
            ...applicationsToImport.map((application) => [`application:${application.id}`, application] as const),
            ...resumes.map((resume) => [`resume:${resume.id}`, resume] as const),
        ];
        for (let index = 0; index < entries.length; index += 1) {
            const [key, value] = entries[index];
            onProgress?.(`Restoring records (${index + 1} of ${entries.length})…`);
            const saved = await store.kv.set(key, JSON.stringify(value));
            if (!saved) throw new Error('Puter did not save all backup records. The import will be rolled back where possible.');
            writtenKeys.push(key);
        }

        return {
            resumeCount: resumes.length,
            applicationCount: applicationsToImport.length,
            skippedResumeCount,
            skippedApplicationCount,
        };
    } catch (error) {
        await Promise.all(writtenKeys.map((key) => store.kv.del(key).catch(() => undefined)));
        await Promise.all(uploadedPaths.map((path) => store.fs.delete(path).catch(() => undefined)));
        throw error;
    }
}
