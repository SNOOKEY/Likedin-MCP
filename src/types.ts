export type PostingTarget = "member" | "organization";

export type PostAudience = "recruiters" | "investors" | "mixed";

export interface ContentPillar {
  slug: string;
  title: string;
  audiences: PostAudience[];
  angles: string[];
  defaultHashtags: string[];
}

export interface ContentProfile {
  identity: {
    fullName: string;
    role: string;
    startupName: string;
    startupTagline: string;
    startupStage: string;
    location: string;
    websiteUrl?: string;
    organizationUrn?: string;
    defaultPostingTarget: PostingTarget;
  };
  positioning: {
    mission: string;
    investorNarrative: string[];
    recruiterNarrative: string[];
    proofPoints: string[];
    skillsToHighlight: string[];
  };
  voice: {
    tone: string[];
    avoid: string[];
    ctaStyle: string;
  };
  contentPillars: ContentPillar[];
}

export interface AppConfig {
  clientId?: string;
  clientSecret?: string;
  redirectUri?: string;
  version: string;
  defaultScopes: string[];
  contentProfilePath: string;
  contentProfileExamplePath: string;
  tokenPath: string;
  postLogPath: string;
  organizationUrn?: string;
}

export interface StoredToken {
  accessToken: string;
  accessTokenExpiresAt?: string;
  refreshToken?: string;
  refreshTokenExpiresAt?: string;
  scope?: string[];
  tokenType?: string;
  updatedAt: string;
}

export interface PublishedPostLogEntry {
  publishedAt: string;
  audience: PostAudience;
  target: PostingTarget;
  pillarSlug: string;
  authorUrn: string;
  postUrn: string;
  commentary: string;
  hashtags: string[];
  articleUrl?: string;
}

export interface DailyPostBrief {
  postingDate: string;
  audience: PostAudience;
  target: PostingTarget;
  pillarSlug: string;
  pillarTitle: string;
  angle: string;
  hook: string;
  valueBullets: string[];
  cta: string;
  hashtags: string[];
}

export interface DraftedPost extends DailyPostBrief {
  postText: string;
  samplingUsed: boolean;
  profileSummary: string;
}

export interface LinkedInMemberProfile {
  id: string;
  localizedFirstName?: string;
  localizedLastName?: string;
  localizedHeadline?: string;
  vanityName?: string;
}

export interface TokenExchangeResult {
  access_token: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  scope?: string;
  token_type?: string;
}
