export function assertTeamsReview(workspace: string | null, capture: any, review: any): void;
export function publicTeamsInspection(inspected: any): {
    sourceType: 'teams'; namespace: string; channels: any[]; actors: any[]; omissions: any[];
    completeness: 'unknown'; sourceAuthenticityVerified: false;
};
