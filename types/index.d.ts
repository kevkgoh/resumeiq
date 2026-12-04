interface Resume {
    id: string;
    companyName?: string;
    jobTitle?: string;
    jobDescription?: string;
    jobUrl?: string;
    createdAt?: string;
    versionGroupId?: string;
    applicationId?: string;
    versionNumber?: number;
    resumeText?: string[];
    draftText?: string;
    appliedRewriteIds?: string[];
    appliedRewrites?: AppliedResumeRewrite[];
    resumeDocument?: {
        name: string;
        contact: string;
        nameFormattedContent?: string;
        contactFormattedContent?: string;
        sections: { heading: string; content: string; formattedContent?: string; boldLines?: number[] }[];
    };
    imagePath: string;
    resumePath: string;
    originalFileName?: string;
    feedback: Feedback;
}

type ApplicationStatus = 'not-tracked' | 'preparing' | 'applied' | 'interviewing' | 'offer' | 'rejected' | 'withdrawn';

interface TrackedApplication {
    id: string;
    companyName: string;
    jobTitle: string;
    status: ApplicationStatus;
    appliedDate?: string;
    followUpDate?: string;
    notes?: string;
    jobUrl?: string;
    createdAt?: string;
    updatedAt?: string;
}

interface Feedback {
    overallScore: number;
    resumeHighlights?: {
        id: string;
        page: number;
        excerpt: string;
        suggestedChange: string;
        reason: string;
        rewriteId?: string;
        exampleRewrite?: string;
    }[];
    actionPlan?: {
        priority: number;
        title: string;
        reason: string;
        action: string;
    }[];
    bulletRewrites?: {
        id?: string;
        page?: number;
        original: string;
        rewrite: string;
        explanation: string;
    }[];
    ATS: {
        score: number;
        tips: {
            type: "good" | "improve";
            tip: string;
        }[];
    };
    toneAndStyle: {
        score: number;
        tips: {
            type: "good" | "improve";
            tip: string;
            explanation: string;
        }[];
    };
    content: {
        score: number;
        tips: {
            type: "good" | "improve";
            tip: string;
            explanation: string;
        }[];
    };
    structure: {
        score: number;
        tips: {
            type: "good" | "improve";
            tip: string;
            explanation: string;
        }[];
    };
    skills: {
        score: number;
        tips: {
            type: "good" | "improve";
            tip: string;
            explanation: string;
        }[];
    };
}

interface AppliedResumeRewrite {
    id: string;
    page: number;
    original: string;
    replacement: string;
}
