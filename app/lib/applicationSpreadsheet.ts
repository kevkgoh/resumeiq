import * as XLSX from 'xlsx-js-style';

const STATUS_VALUES: ApplicationStatus[] = [
    'not-tracked', 'preparing', 'applied', 'interviewing', 'offer', 'rejected', 'withdrawn',
];

const STATUS_LABELS: Record<ApplicationStatus, string> = {
    'not-tracked': 'Not tracked', preparing: 'Preparing', applied: 'Applied',
    interviewing: 'Interviewing', offer: 'Offer', rejected: 'Rejected', withdrawn: 'Withdrawn',
};

const STATUS_FILL: Record<ApplicationStatus, string> = {
    'not-tracked': 'E2E8F0', preparing: 'E0E7FF', applied: 'DBEAFE',
    interviewing: 'EDE9FE', offer: 'D1FAE5', rejected: 'FFE4E6', withdrawn: 'F1F5F9',
};

export type ApplicationSpreadsheetRow = {
    rowNumber: number;
    id?: string;
    companyName: string;
    jobTitle: string;
    status?: ApplicationStatus;
    appliedDate?: string;
    followUpDate?: string;
    notes?: string;
    jobUrl?: string;
    errors: string[];
};

type ApplicationExport = TrackedApplication & { resumes?: Resume[] };

const columns = [
    'Application ID', 'Company', 'Role', 'Status', 'Applied Date', 'Follow-up Date', 'Notes', 'Job URL',
];

const headerStyle = {
    font: { bold: true, color: { rgb: 'FFFFFF' }, sz: 11 },
    fill: { fgColor: { rgb: '3730A3' } },
    alignment: { vertical: 'center', horizontal: 'left' },
    border: { bottom: { style: 'medium', color: { rgb: '312E81' } } },
};

const setCellStyle = (sheet: XLSX.WorkSheet, address: string, style: Record<string, unknown>) => {
    if (sheet[address]) sheet[address].s = style;
};

export function createApplicationWorkbook(applications: ApplicationExport[]) {
    const workbook = XLSX.utils.book_new();
    const active = applications.filter((item) => ['preparing', 'applied', 'interviewing'].includes(item.status)).length;
    const interviews = applications.filter((item) => item.status === 'interviewing').length;
    const offers = applications.filter((item) => item.status === 'offer').length;
    const followUps = applications.filter((item) => item.followUpDate && item.followUpDate <= new Date().toISOString().slice(0, 10)
        && !['offer', 'rejected', 'withdrawn'].includes(item.status)).length;

    const overview = XLSX.utils.aoa_to_sheet([
        ['ResumeIQ · Application Tracker'],
        ['Exported', new Date().toLocaleString()],
        [],
        ['Dashboard summary', 'Count'],
        ['Total applications', applications.length],
        ['Active applications', active],
        ['Interviews', interviews],
        ['Offers', offers],
        ['Follow-ups due', followUps],
        [],
        ['Use the Applications sheet to update tracker fields and import them back into ResumeIQ.'],
        ['Application IDs are used to match existing records. Leave an ID blank to import as a new tracker entry.'],
        ['Resume PDFs and AI review data are not included in this spreadsheet. Use JSON backup for full restore.'],
    ]);
    overview['!cols'] = [{ wch: 76 }, { wch: 24 }];
    overview['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } }];
    setCellStyle(overview, 'A1', { font: { bold: true, color: { rgb: 'FFFFFF' }, sz: 18 }, fill: { fgColor: { rgb: '312E81' } }, alignment: { vertical: 'center' } });
    setCellStyle(overview, 'A4', headerStyle);
    setCellStyle(overview, 'B4', headerStyle);
    overview['!rows'] = [{ hpt: 34 }, { hpt: 23 }, { hpt: 10 }, { hpt: 24 }];
    for (let row = 4; row <= 8; row += 1) {
        setCellStyle(overview, `A${row + 1}`, { font: { bold: true, color: { rgb: '334155' } }, fill: { fgColor: { rgb: row % 2 ? 'F8FAFC' : 'FFFFFF' } } });
        setCellStyle(overview, `B${row + 1}`, { font: { bold: true, color: { rgb: '4338CA' }, sz: 12 }, fill: { fgColor: { rgb: row % 2 ? 'F8FAFC' : 'FFFFFF' } }, alignment: { horizontal: 'center' } });
    }
    for (const address of ['A11', 'A12', 'A13']) setCellStyle(overview, address, { font: { color: { rgb: '475569' }, sz: 10 }, alignment: { wrapText: true, vertical: 'top' } });

    const rows = applications.map((application) => [
        application.id,
        application.companyName,
        application.jobTitle,
        STATUS_LABELS[application.status] || STATUS_LABELS['not-tracked'],
        application.appliedDate || '',
        application.followUpDate || '',
        application.notes || '',
        application.jobUrl || '',
    ]);
    const applicationsSheet = XLSX.utils.aoa_to_sheet([columns, ...rows]);
    applicationsSheet['!cols'] = [
        { wch: 38 }, { wch: 26 }, { wch: 30 }, { wch: 18 },
        { wch: 16 }, { wch: 18 }, { wch: 48 }, { wch: 44 },
    ];
    applicationsSheet['!autofilter'] = { ref: `A1:H${Math.max(rows.length + 1, 1)}` };
    applicationsSheet['!views'] = [{ state: 'frozen', ySplit: 1, topLeftCell: 'A2', activePane: 'bottomLeft' }];
    applicationsSheet['!rows'] = [{ hpt: 28 }, ...rows.map(() => ({ hpt: 34 }))];
    columns.forEach((_, index) => setCellStyle(applicationsSheet, XLSX.utils.encode_cell({ r: 0, c: index }), headerStyle));
    rows.forEach((row, index) => {
        const sheetRow = index + 1;
        const status = applications[index].status;
        const baseFill = index % 2 ? 'F8FAFC' : 'FFFFFF';
        for (let column = 0; column < columns.length; column += 1) {
            setCellStyle(applicationsSheet, XLSX.utils.encode_cell({ r: sheetRow, c: column }), {
                font: { color: { rgb: '1E293B' }, sz: 10 },
                fill: { fgColor: { rgb: baseFill } },
                alignment: { vertical: 'top', wrapText: column === 6 },
                border: { bottom: { style: 'hair', color: { rgb: 'E2E8F0' } } },
            });
        }
        setCellStyle(applicationsSheet, `D${sheetRow + 1}`, {
            font: { bold: true, color: { rgb: '334155' }, sz: 10 },
            fill: { fgColor: { rgb: STATUS_FILL[status] || STATUS_FILL['not-tracked'] } },
            alignment: { vertical: 'center', horizontal: 'center' },
        });
        const urlCell = applicationsSheet[`H${sheetRow + 1}`];
        if (urlCell && typeof urlCell.v === 'string' && /^https?:\/\//i.test(urlCell.v)) {
            urlCell.l = { Target: urlCell.v, Tooltip: 'Open job listing' };
            urlCell.s = { font: { color: { rgb: '4338CA' }, underline: true, sz: 10 }, alignment: { vertical: 'top' } };
        }
    });

    const guide = XLSX.utils.aoa_to_sheet([
        ['Importing tracker updates'],
        ['1. Edit rows in the Applications sheet. Keep Company and Role filled in.'],
        ['2. Keep Application ID unchanged to update a matching record. Clear it to import a new tracker entry.'],
        ['3. Status must be one of: Not tracked, Preparing, Applied, Interviewing, Offer, Rejected, Withdrawn.'],
        ['4. Dates should use YYYY-MM-DD. Job URLs must begin with http:// or https://.'],
        ['5. Import shows a preview and lets you update matching records or skip them.'],
        ['This spreadsheet imports tracker details only. It does not include resumes, resume versions, or AI review data.'],
    ]);
    guide['!cols'] = [{ wch: 112 }];
    guide['!rows'] = [{ hpt: 30 }, ...Array.from({ length: 6 }, () => ({ hpt: 25 }))];
    setCellStyle(guide, 'A1', { font: { bold: true, color: { rgb: 'FFFFFF' }, sz: 16 }, fill: { fgColor: { rgb: '312E81' } } });
    for (let row = 2; row <= 7; row += 1) setCellStyle(guide, `A${row}`, { font: { color: { rgb: '334155' }, sz: 11 }, alignment: { wrapText: true, vertical: 'center' }, fill: { fgColor: { rgb: row % 2 ? 'F8FAFC' : 'FFFFFF' } } });

    XLSX.utils.book_append_sheet(workbook, overview, 'Overview');
    XLSX.utils.book_append_sheet(workbook, applicationsSheet, 'Applications');
    XLSX.utils.book_append_sheet(workbook, guide, 'Import Guide');
    return XLSX.write(workbook, { type: 'array', bookType: 'xlsx', cellStyles: true });
}

const normalizedHeader = (value: unknown) => String(value ?? '').trim().toLocaleLowerCase().replace(/[^a-z0-9]/g, '');
const asText = (value: unknown) => value == null ? '' : String(value).trim();

const parseDate = (value: unknown): { value?: string; error?: string } => {
    if (value == null || value === '') return {};
    if (value instanceof Date && !Number.isNaN(value.getTime())) return { value: value.toISOString().slice(0, 10) };
    if (typeof value === 'number') {
        const parsed = XLSX.SSF.parse_date_code(value);
        if (parsed) return { value: `${String(parsed.y).padStart(4, '0')}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}` };
        return { error: 'Date must be a valid date in YYYY-MM-DD format.' };
    }
    const text = asText(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return { error: 'Date must use YYYY-MM-DD format.' };
    const date = new Date(`${text}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) return { error: 'Date is not valid.' };
    return { value: text };
};

export function parseApplicationWorkbook(data: ArrayBuffer): ApplicationSpreadsheetRow[] {
    const workbook = XLSX.read(data, { type: 'array', cellDates: true });
    const sheet = workbook.Sheets.Applications;
    if (!sheet) throw new Error('This workbook needs an Applications sheet. Use the ResumeIQ Excel export template.');
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: true, blankrows: false });
    if (!rows.length) throw new Error('The Applications sheet is empty.');
    if (rows.length > 2001) throw new Error('This import is limited to 2,000 application rows at a time.');

    const headers = rows[0].map(normalizedHeader);
    const indexes = new Map(headers.map((header, index) => [header, index]));
    for (const required of ['company', 'role']) {
        if (!indexes.has(required)) throw new Error(`The Applications sheet is missing the required “${required === 'company' ? 'Company' : 'Role'}” column.`);
    }
    const read = (row: unknown[], name: string) => row[indexes.get(name) ?? -1];

    return rows.slice(1).map((row, index) => {
        const companyName = asText(read(row, 'company'));
        const jobTitle = asText(read(row, 'role'));
        const rawStatus = asText(read(row, 'status'));
        const statusKey = rawStatus.toLocaleLowerCase().replace(/\s+/g, '-');
        const status = STATUS_VALUES.find((item) => item === statusKey || STATUS_LABELS[item].toLocaleLowerCase() === rawStatus.toLocaleLowerCase());
        const errors: string[] = [];
        if (!companyName) errors.push('Company is required.');
        if (!jobTitle) errors.push('Role is required.');
        if (rawStatus && !status) errors.push('Status must be one of the listed tracker statuses.');

        const applied = parseDate(read(row, 'applieddate'));
        const followUp = parseDate(read(row, 'followupdate'));
        if (applied.error) errors.push(`Applied date: ${applied.error}`);
        if (followUp.error) errors.push(`Follow-up date: ${followUp.error}`);
        const jobUrl = asText(read(row, 'joburl'));
        if (jobUrl) {
            try {
                const url = new URL(jobUrl);
                if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) errors.push('Job URL must begin with http:// or https://.');
            } catch { errors.push('Job URL must be a complete http:// or https:// address.'); }
        }
        const id = asText(read(row, 'applicationid')) || undefined;
        if (id && !/^[A-Za-z0-9_-]{1,128}$/.test(id)) errors.push('Application ID contains unsupported characters.');

        return {
            rowNumber: index + 2,
            id,
            companyName,
            jobTitle,
            status,
            appliedDate: applied.value,
            followUpDate: followUp.value,
            notes: asText(read(row, 'notes')) || undefined,
            jobUrl: jobUrl || undefined,
            errors,
        };
    }).filter((row) => row.companyName || row.jobTitle || row.id || row.appliedDate || row.followUpDate || row.notes || row.jobUrl);
}
