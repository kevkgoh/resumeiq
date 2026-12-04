# ResumeIQ

ResumeIQ helps job seekers tailor a resume to a specific role and keep their applications organized. Upload a PDF resume, provide the job details, review AI-generated feedback, and track the application alongside resume versions.

## Features

- **Resume analysis:** Extracts text from a PDF resume in the browser and compares it with a target job description using Puter AI (`openai/gpt-4o`). The upload form validates company, role, and job-description details before analysis.
- **ATS-oriented feedback:** Shows an estimated match score, category feedback, resume highlights, and concrete example bullet rewrites linked to passages in the uploaded resume. Clicking a suggestion selects its passage in the PDF when it can be matched confidently.
- **Resume review and editing:** View and download the original PDF beside the review, apply or customize suggested rewrites, and edit structured resume sections with bold, italic, underline, links, text alignment, and right-aligned dates.
- **Resume exports:** Save the edited draft and export a searchable, one-page A4 PDF or a Word (`.docx`) document. Dense PDF drafts may be scaled to fit; Word documents may flow onto additional pages. Neither format is guaranteed to reproduce the original PDF layout exactly.
- **Application tracker:** Track company, role, status, application and follow-up dates, notes, and the job listing URL. Search and filter applications, view summary counts, and keep multiple resume reviews/versions associated with an application.
- **Job detail import:** Import details from MyCareersFuture, LinkedIn public pages, and other pages that expose recognizable job-posting data. Import is best-effort, is limited to public pages, and may be incomplete; review the imported details before analysis. Manual entry is available when a site blocks access or its listing cannot be recognized.
- **Backup and export:** Download/import a full JSON backup for resumes, review data, application records, and associated files. Export/import application tracker rows as a formatted Excel workbook; Excel files do not include resume PDFs or AI reviews.
- **Resume file management:** Store original resume PDFs and generated previews in Puter storage, with resume files removed when the associated resume/application is permanently deleted in the app.
- **Responsive interface:** Use the tracker, uploader, and resume review on desktop or mobile screens.
- **Help page:** Read the in-app FAQ at `/faq` for guidance about analysis, exports, tracker data, and Puter usage.

## Tech stack

- React 19 and TypeScript
- React Router 7 with Vite
- Tailwind CSS 4
- Puter.js for authentication, AI, cloud files, and key-value storage
- PDF.js for in-browser PDF text extraction, rendering, and previews
- `xlsx-js-style` for application tracker spreadsheets
- Zustand for client-side state

## Architecture

The app is a browser-first React Router application. Puter.js is loaded by the root document and wrapped by the Zustand store in `app/lib/puter.ts`; the app uses that wrapper to call Puter authentication, AI, filesystem, key-value storage, and network fetch APIs. There is no separate application database or custom API server in the current architecture.

```mermaid
flowchart LR
    User([User])

    subgraph Browser[ResumeIQ in the browser]
        UI[React Router pages and components]
        State[Zustand store and app logic]
        PDF[PDF.js: extract text and render pages]
        Exports[Resume exports and JSON or Excel tools]
        UI <--> State
        UI <--> PDF
        UI <--> Exports
    end

    subgraph Puter[Puter services via Puter.js]
        Auth[Authentication]
        AI[AI chat: openai/gpt-4o]
        FS[Filesystem: original PDFs and previews]
        KV[Key-value store: resume and application records]
        Fetch[Network fetch for public job listings]
    end

    Listings[Public job listing pages and MyCareersFuture API]
    User <--> UI
    State <--> Auth
    State <--> FS
    State <--> KV
    State -->|resume file and analysis prompt| AI
    AI -->|analysis feedback| State
    State <--> Fetch
    Fetch <--> Listings
    PDF -->|extracted resume text| State
    State -->|resume text and records| Exports
    FS -->|original resume and preview files| Exports
```

### Main data flows

- **Resume analysis:** PDF.js extracts resume text and renders page previews in the browser. The upload flow saves the original PDF and preview in Puter filesystem storage, then sends the PDF reference and job-specific prompt to Puter AI. The response is parsed and checked against extracted resume text before review highlights and rewrite suggestions are shown.
- **Application tracking:** The dashboard reads and writes application and resume metadata in Puter key-value storage. Resume files remain in Puter filesystem storage and are linked from those records.
- **Job imports:** The upload page fetches a public listing through Puter.js, extracts available job details, and lets the user review them before analysis.
- **Backups and exports:** JSON backup/restore combines metadata from key-value storage with resume files from filesystem storage. Excel workbooks contain tracker fields only. Resume PDF and Word exports are generated in the browser from the edited draft.

The architecture means the signed-in user's Puter account supplies the app's AI and cloud storage resources. Resume and job information is sent to Puter AI when an analysis is requested; account limits and service availability apply.

## How it works

1. The user signs in through Puter.js.
2. ResumeIQ extracts text and page formatting from the uploaded PDF in the browser, then sends the resume and target job context to Puter AI (`openai/gpt-4o`) for analysis.
3. The analysis is checked and matched against extracted resume passages so feedback and suggested rewrites can be connected to highlights in the PDF review.
4. Resume records and application tracker records are saved in the user's Puter key-value store. Original PDFs and generated preview files are saved in Puter filesystem storage.
5. Users can edit a resume draft and export it, or download backups and tracker spreadsheets from the dashboard.

AI feedback is advisory. Users should verify that suggestions are accurate and truthful before applying them to a resume.

## Requirements

- Node.js 20 or newer
- npm
- A Puter account and a browser with access to `https://js.puter.com/v2/`

ResumeIQ uses Puter.js directly in the browser. Users sign in with Puter, and their Puter account provides the app's authentication, AI usage, file storage, and key-value storage. AI analysis and cloud storage are subject to Puter's account limits and policies. No `.env` file is required by the current project configuration.

## Getting started

Clone the repository, then install dependencies:

```bash
git clone <repository-url>
cd ai-resume-analyser
npm install
```

Start the development server:

```bash
npm run dev
```

Open the local URL printed by Vite (normally `http://localhost:5173`), sign in with Puter, and start from the application dashboard. To analyze a resume, add an application or open the upload page, enter the company, role, and job description, then upload a PDF resume.

## Available commands

```bash
npm run dev        # Start the local development server
npm run typecheck  # Generate React Router types and run TypeScript checks
npm run build      # Create the production build
npm run start      # Serve the production build
```

## Production build

Build and serve locally:

```bash
npm run build
npm run start
```

The production server listens on port `3000` by default. A Docker image can be built and run with:

```bash
docker build -t resumeiq .
docker run --rm -p 3000:3000 resumeiq
```

The app can be deployed to a Node.js hosting platform or a container service. The deployment must allow the browser to load Puter.js and reach Puter's services. The current application relies on browser-side Puter integration; configure any hosting platform's build/start commands to use `npm run build` and `npm run start`.

## Data and backups

- Application records, resume review data, and resume files are stored under the signed-in user's Puter account.
- **JSON backup** is intended for a fuller migration or restore and can include resume/review data and associated files. Treat it as private because it may contain personal information and resume content.
- Re-importing a JSON backup skips resume and application records whose IDs already exist, rather than duplicating them. The current JSON backup format has a 200 MB size limit.
- **Excel export/import** is for application tracker details only. The workbook contains Overview, Applications, and Import Guide sheets; it does not store or restore resume PDFs, resume versions, or AI feedback. Keep an Application ID unchanged to match an existing record. During import, choose whether matching records should be updated or skipped; clearing an ID creates a new tracker entry. Imports accept `.xlsx` and `.xls`, up to 10 MB and 2,000 application rows.
- Deleting a resume or application in ResumeIQ permanently deletes its associated stored resume files through the app's Puter file operations. Keep a backup first if you may need those files later.

Resume PDFs contain personal information. Backups can include that information, so store backup files securely and only import files you trust. Puter service availability, account limits, and data handling are governed by Puter's own terms and account settings.

## Project structure

```text
app/
  components/
    ActionableFeedback.tsx   AI feedback and suggested rewrite UI
    ApplicationCard.tsx      Editable application tracker entry and linked resume versions
    ATS.tsx                   ATS score explanation
    Details.tsx               Resume analysis details
    FileUploader.tsx          Resume PDF upload control
    Navbar.tsx                Shared navigation
    Accordion.tsx             Accordion UI used for analysis details
    ResumeDraftEditor.tsx     Rich-text resume draft editor
    ResumePdfViewer.tsx       PDF preview, highlights, and export rendering
    Summary.tsx               Analysis summary
    ScoreBadge.tsx            Score label
    ScoreCircle.tsx           Circular score display
    ScoreGauge.tsx            Gauge-style score display
  constants/
    index.ts                  Analysis prompt/instructions
  lib/
    applicationSpreadsheet.ts Excel tracker export/import and row parsing
    pdf2image.ts              PDF.js loading, text extraction, and page rendering
    puter.ts                  Puter auth, AI, filesystem, and key-value store wrapper
    resumeBackup.ts           Full JSON backup and restore helpers
    utils.ts                  Shared formatting and resume-text utilities
  routes/
    auth.tsx                  Puter sign-in page
    faq.tsx                   User help and FAQ page
    home.tsx                  Dashboard, application tracker, and data import/export
    upload.tsx                Job detail entry/import and resume analysis workflow
    resume.tsx                Resume review, editing, versioning, and exports
    wipe.tsx                  Destructive account-data cleanup utility
  routes.ts                   URL-to-route configuration
  root.tsx                    HTML document, global styles, and Puter.js loading
  app.css                     Global styles and Tailwind entry point
public/
  icons/                      UI status and navigation icons
  images/                     Backgrounds, examples, and scan illustrations
  pdf.worker.min.mjs          PDF.js worker asset
package.json                  Scripts and dependency manifest
vite.config.ts                Vite and Tailwind configuration
react-router.config.ts        React Router framework configuration
Dockerfile                    Multi-stage Docker build
types/                        Shared app and Puter.js TypeScript definitions
tsconfig.json                 TypeScript configuration
README.md                     Project documentation
```

`ResumeCard.tsx` and `ResumeHighlights.tsx` are legacy components not currently imported by the configured routes. The `resumes` sample-data export at the top of `app/constants/index.ts` is also not used by the live flow; that file's analysis prompt remains in use.

### Main routes

| Route | Purpose |
| --- | --- |
| `/` | Application dashboard, tracker, resume versions, and backup tools |
| `/auth` | Sign in to Puter |
| `/faq` | Answers about analysis, editing, application tracking, exports, and data handling |
| `/upload` | Add a resume and job details for analysis; can be opened with an application query parameter to attach the review to a tracker entry |
| `/resume/:id` | Review and edit a saved resume analysis |
| `/wipe` | Destructive cleanup utility that clears stored app data; use with care |

When adding a feature, keep route-level page orchestration in `app/routes/`, reusable UI in `app/components/`, and shared processing/storage logic in `app/lib/` where practical.

## Notes and limitations

- Resume input currently uses PDF files.
- Job listing import has a 15-second timeout and only works when the listing is public and its data can be fetched and recognized. MyCareersFuture uses its public job API; LinkedIn import avoids falling back to the entire page when a description is unavailable. Other sites are best-effort. Review all imported fields and use manual entry as a fallback.
- Analysis has a two-minute timeout. If it expires, ResumeIQ returns to the dashboard and displays a message; files uploaded for the failed analysis are cleaned up where possible.
- AI quota and storage-limit errors block additional analysis/upload attempts for the current session and show account-specific guidance. Routine tracker edits do not invoke AI, but cloud storage operations remain subject to Puter service limits.
- A tracker row imported from Excel starts without a resume review. Open the application card and choose its resume upload action to attach a review.
- Analysis results are AI-generated suggestions. Review them before changing a resume or sending an application.
- Limits for AI, storage, and network access are controlled by Puter and may vary by account or plan.

