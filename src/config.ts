import fs from "node:fs/promises";
import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod/v4";
import type { AppConfig, ContentProfile } from "./types.js";

dotenv.config();

const postingTargetSchema = z.enum(["member", "organization"]);
const audienceSchema = z.enum(["recruiters", "investors", "mixed"]);

const profileSchema = z.object({
  identity: z.object({
    fullName: z.string().min(1),
    role: z.string().min(1),
    startupName: z.string().min(1),
    startupTagline: z.string().min(1),
    startupStage: z.string().min(1),
    location: z.string().min(1),
    websiteUrl: z.string().url().optional(),
    organizationUrn: z.string().optional(),
    defaultPostingTarget: postingTargetSchema
  }),
  positioning: z.object({
    mission: z.string().min(1),
    investorNarrative: z.array(z.string().min(1)).min(1),
    recruiterNarrative: z.array(z.string().min(1)).min(1),
    proofPoints: z.array(z.string().min(1)).min(1),
    skillsToHighlight: z.array(z.string().min(1)).min(1)
  }),
  voice: z.object({
    tone: z.array(z.string().min(1)).min(1),
    avoid: z.array(z.string().min(1)).min(1),
    ctaStyle: z.string().min(1)
  }),
  contentPillars: z.array(
    z.object({
      slug: z.string().min(1),
      title: z.string().min(1),
      audiences: z.array(audienceSchema).min(1),
      angles: z.array(z.string().min(1)).min(1),
      defaultHashtags: z.array(z.string().min(1)).min(1)
    })
  ).min(1)
});

function resolvePath(inputPath: string | undefined, fallbackRelativePath: string): string {
  if (!inputPath || inputPath.trim().length === 0) {
    return path.resolve(process.cwd(), fallbackRelativePath);
  }

  return path.isAbsolute(inputPath)
    ? inputPath
    : path.resolve(process.cwd(), inputPath);
}

export function loadAppConfig(): AppConfig {
  return {
    clientId: process.env.LINKEDIN_CLIENT_ID,
    clientSecret: process.env.LINKEDIN_CLIENT_SECRET,
    redirectUri: process.env.LINKEDIN_REDIRECT_URI,
    version: process.env.LINKEDIN_VERSION?.trim() || "202604",
    defaultScopes: (process.env.LINKEDIN_DEFAULT_SCOPES || "openid profile email w_member_social r_liteprofile")
      .split(/\s+/)
      .filter(Boolean),
    contentProfilePath: resolvePath(process.env.LINKEDIN_CONTENT_PROFILE_PATH, "config/profile.json"),
    contentProfileExamplePath: path.resolve(process.cwd(), "config/profile.example.json"),
    tokenPath: resolvePath(process.env.LINKEDIN_TOKEN_PATH, "data/linkedin-token.json"),
    postLogPath: resolvePath(process.env.LINKEDIN_POST_LOG_PATH, "data/post-log.json"),
    organizationUrn: process.env.LINKEDIN_ORGANIZATION_URN
  };
}

export async function loadContentProfile(config: AppConfig): Promise<{
  profile: ContentProfile;
  profilePath: string;
  usingExampleProfile: boolean;
}> {
  const profilePath = config.contentProfilePath;
  const examplePath = config.contentProfileExamplePath;
  const candidatePath = await fileExists(profilePath) ? profilePath : examplePath;
  const raw = await fs.readFile(candidatePath, "utf8");
  const parsed = JSON.parse(raw);
  const profile = profileSchema.parse(parsed) as ContentProfile;

  return {
    profile,
    profilePath: candidatePath,
    usingExampleProfile: candidatePath === examplePath
  };
}

export async function ensureParentDirectory(filePath: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
}

export async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}
