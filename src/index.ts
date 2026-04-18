#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import * as z from "zod/v4";
import { loadAppConfig, loadContentProfile } from "./config.js";
import {
  buildFallbackPost,
  buildProfileSummary,
  buildSamplingPrompt,
  finalizeSampledDraft,
  planDailyPost
} from "./content-strategy.js";
import { LinkedInApiClient } from "./linkedin-api.js";
import { appendPostLog, loadPostLog, loadStoredToken, saveStoredToken } from "./store.js";
import type {
  DailyPostBrief,
  DraftedPost,
  PostAudience,
  PostingTarget,
  PublishedPostLogEntry,
  StoredToken
} from "./types.js";

const config = loadAppConfig();
const server = new McpServer({
  name: "linkedin-posting-mcp",
  version: "1.0.0"
}, {
  capabilities: {
    logging: {}
  }
});

const linkedin = new LinkedInApiClient(config);

function maskToken(token: string | undefined): string | undefined {
  if (!token) {
    return undefined;
  }

  if (token.length <= 12) {
    return `${token.slice(0, 4)}...`;
  }

  return `${token.slice(0, 6)}...${token.slice(-4)}`;
}

async function getProfileContext() {
  return loadContentProfile(config);
}

async function getPostLog(): Promise<PublishedPostLogEntry[]> {
  return loadPostLog(config.postLogPath);
}

async function resolveAccessToken(explicitAccessToken?: string): Promise<{
  accessToken: string;
  tokenRecord: StoredToken | null;
  source: "argument" | "stored";
}> {
  if (explicitAccessToken) {
    return {
      accessToken: explicitAccessToken,
      tokenRecord: null,
      source: "argument"
    };
  }

  const storedToken = await loadStoredToken(config.tokenPath);
  if (!storedToken?.accessToken) {
    throw new Error("No access token provided and no stored token found. Use get_linkedin_auth_url and exchange_linkedin_code first.");
  }

  if (!linkedin.isExpired(storedToken.accessTokenExpiresAt)) {
    return {
      accessToken: storedToken.accessToken,
      tokenRecord: storedToken,
      source: "stored"
    };
  }

  if (!storedToken.refreshToken) {
    throw new Error("Stored access token is expired and no refresh token is available. Re-run the OAuth flow.");
  }

  const refreshed = await linkedin.refreshAccessToken(storedToken.refreshToken);
  const mergedToken = linkedin.toStoredToken(refreshed, storedToken);
  await saveStoredToken(config.tokenPath, mergedToken);

  return {
    accessToken: mergedToken.accessToken,
    tokenRecord: mergedToken,
    source: "stored"
  };
}

async function createBrief(params: {
  audience: PostAudience;
  dayOffset?: number;
  target?: PostingTarget;
  preferredPillarSlug?: string;
}): Promise<DailyPostBrief> {
  const { profile } = await getProfileContext();
  const recentPosts = await getPostLog();
  return planDailyPost(profile, recentPosts, params);
}

async function draftPost(params: {
  audience: PostAudience;
  maxCharacters: number;
  dayOffset?: number;
  target?: PostingTarget;
  preferredPillarSlug?: string;
  useSampling?: boolean;
}): Promise<DraftedPost> {
  const { profile } = await getProfileContext();
  const recentPosts = await getPostLog();
  const brief = planDailyPost(profile, recentPosts, params);
  const fallback = buildFallbackPost(profile, brief, params.maxCharacters);

  if (!params.useSampling) {
    return fallback;
  }

  try {
    const prompt = buildSamplingPrompt(profile, brief, params.maxCharacters);
    const response = await server.server.createMessage({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: prompt
          }
        }
      ],
      maxTokens: 700
    });

    if (response.content.type !== "text") {
      return fallback;
    }

    return finalizeSampledDraft(profile, brief, response.content.text, params.maxCharacters);
  } catch {
    return fallback;
  }
}

function toStructuredRecord<T extends object>(value: T): T & Record<string, unknown> {
  return value as T & Record<string, unknown>;
}

async function resolveAuthorUrn(params: {
  accessToken?: string;
  explicitAuthorUrn?: string;
  target: PostingTarget;
  organizationUrnFromConfig?: string;
}): Promise<{ authorUrn: string; resolvedFrom: string }> {
  if (params.explicitAuthorUrn) {
    return { authorUrn: params.explicitAuthorUrn, resolvedFrom: "input" };
  }

  if (params.target === "organization" && params.organizationUrnFromConfig) {
    return { authorUrn: params.organizationUrnFromConfig, resolvedFrom: "config" };
  }

  if (!params.accessToken) {
    throw new Error("An access token is required to resolve a member author URN automatically.");
  }

  const authorUrn = await linkedin.resolveAuthorUrn({
    accessToken: params.accessToken,
    target: params.target
  });

  return {
    authorUrn,
    resolvedFrom: "linkedin-api"
  };
}

server.registerResource(
  "linkedin-profile",
  "linkedin://profile/current",
  {
    title: "LinkedIn Content Profile",
    description: "The active startup and positioning profile used to plan recruiter and investor friendly posts.",
    mimeType: "application/json"
  },
  async () => {
    const { profile, profilePath, usingExampleProfile } = await getProfileContext();
    return {
      contents: [
        {
          uri: "linkedin://profile/current",
          text: JSON.stringify(
            {
              profilePath,
              usingExampleProfile,
              profile
            },
            null,
            2
          )
        }
      ]
    };
  }
);

server.registerResource(
  "linkedin-post-history",
  "linkedin://history/published",
  {
    title: "Published Post History",
    description: "The local publication log used to avoid repetitive startup and career posts.",
    mimeType: "application/json"
  },
  async () => {
    const entries = await getPostLog();
    return {
      contents: [
        {
          uri: "linkedin://history/published",
          text: JSON.stringify(entries, null, 2)
        }
      ]
    };
  }
);

server.registerPrompt(
  "daily-linkedin-post",
  {
    title: "Daily LinkedIn Post Prompt",
    description: "Prompt template for a recruiter and investor visible founder update.",
    argsSchema: {
      audience: z.enum(["recruiters", "investors", "mixed"]).default("mixed"),
      pillarSlug: z.string().optional()
    }
  },
  async ({ audience, pillarSlug }) => {
    const { profile } = await getProfileContext();
    const brief = await createBrief({
      audience,
      preferredPillarSlug: pillarSlug
    });

    return {
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: buildSamplingPrompt(profile, brief, 1200)
          }
        }
      ]
    };
  }
);

server.registerTool(
  "linkedin_setup_status",
  {
    description: "Check whether LinkedIn OAuth, tokens, and startup profile config are ready for daily posting.",
    outputSchema: {
      profilePath: z.string(),
      usingExampleProfile: z.boolean(),
      hasClientId: z.boolean(),
      hasClientSecret: z.boolean(),
      hasRedirectUri: z.boolean(),
      hasStoredAccessToken: z.boolean(),
      hasStoredRefreshToken: z.boolean(),
      tokenExpired: z.boolean(),
      versionHeader: z.string(),
      defaultScopes: z.array(z.string()),
      defaultPostingTarget: z.enum(["member", "organization"]),
      nextRecommendedAction: z.string()
    }
  },
  async () => {
    const [{ profile, profilePath, usingExampleProfile }, storedToken] = await Promise.all([
      getProfileContext(),
      loadStoredToken(config.tokenPath)
    ]);

    const tokenExpired = storedToken?.accessTokenExpiresAt
      ? linkedin.isExpired(storedToken.accessTokenExpiresAt)
      : false;

    const nextRecommendedAction = !config.clientId || !config.clientSecret || !config.redirectUri
      ? "Add your LinkedIn app credentials to .env first."
      : !storedToken?.accessToken
        ? "Run get_linkedin_auth_url, complete consent in your browser, then run exchange_linkedin_code."
        : usingExampleProfile
          ? "Replace config/profile.example.json with your real startup profile at config/profile.json."
          : "You are ready to draft and publish posts.";

    const structuredContent = {
      profilePath,
      usingExampleProfile,
      hasClientId: Boolean(config.clientId),
      hasClientSecret: Boolean(config.clientSecret),
      hasRedirectUri: Boolean(config.redirectUri),
      hasStoredAccessToken: Boolean(storedToken?.accessToken),
      hasStoredRefreshToken: Boolean(storedToken?.refreshToken),
      tokenExpired,
      versionHeader: config.version,
      defaultScopes: config.defaultScopes,
      defaultPostingTarget: profile.identity.defaultPostingTarget,
      nextRecommendedAction
    };

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(structuredContent, null, 2)
        }
      ],
      structuredContent
    };
  }
);

server.registerTool(
  "get_linkedin_auth_url",
  {
    description: "Create a LinkedIn OAuth authorization URL for member posting or company page posting.",
    inputSchema: {
      state: z.string().optional().describe("Optional OAuth state value."),
      includeOrganizationScope: z.boolean().default(false).describe("Include w_organization_social for company page posting.")
    },
    outputSchema: {
      authorizationUrl: z.string(),
      scopes: z.array(z.string())
    }
  },
  async ({ state, includeOrganizationScope }) => {
    const scopes = includeOrganizationScope
      ? Array.from(new Set([...config.defaultScopes, "w_organization_social"]))
      : config.defaultScopes;
    const authorizationUrl = linkedin.buildAuthorizationUrl({
      state,
      scopes
    });

    const structuredContent = {
      authorizationUrl,
      scopes
    };

    return {
      content: [
        {
          type: "text",
          text: `Open this URL in your browser and approve the LinkedIn app:\n\n${authorizationUrl}`
        }
      ],
      structuredContent
    };
  }
);

server.registerTool(
  "exchange_linkedin_code",
  {
    description: "Exchange a LinkedIn OAuth authorization code for an access token and store it locally.",
    inputSchema: {
      code: z.string().min(1),
      codeVerifier: z.string().optional().describe("Optional PKCE code verifier if your OAuth app uses it."),
      persistToken: z.boolean().default(true)
    },
    outputSchema: {
      savedTokenPath: z.string().nullable(),
      accessTokenPreview: z.string(),
      refreshTokenPreview: z.string().nullable(),
      scopes: z.array(z.string()),
      accessTokenExpiresAt: z.string().nullable(),
      refreshTokenExpiresAt: z.string().nullable()
    }
  },
  async ({ code, codeVerifier, persistToken }) => {
    const existingToken = await loadStoredToken(config.tokenPath);
    const token = await linkedin.exchangeCodeForToken(code, codeVerifier);
    const storedToken = linkedin.toStoredToken(token, existingToken ?? undefined);

    if (persistToken) {
      await saveStoredToken(config.tokenPath, storedToken);
    }

    const structuredContent = {
      savedTokenPath: persistToken ? config.tokenPath : null,
      accessTokenPreview: maskToken(storedToken.accessToken) || "unavailable",
      refreshTokenPreview: maskToken(storedToken.refreshToken) || null,
      scopes: storedToken.scope || [],
      accessTokenExpiresAt: storedToken.accessTokenExpiresAt || null,
      refreshTokenExpiresAt: storedToken.refreshTokenExpiresAt || null
    };

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(structuredContent, null, 2)
        }
      ],
      structuredContent
    };
  }
);

server.registerTool(
  "plan_daily_post",
  {
    description: "Choose the next startup or job-oriented LinkedIn post angle for recruiter and investor visibility.",
    inputSchema: {
      audience: z.enum(["recruiters", "investors", "mixed"]).default("mixed"),
      dayOffset: z.number().int().default(0),
      target: z.enum(["member", "organization"]).optional(),
      pillarSlug: z.string().optional()
    },
    outputSchema: {
      postingDate: z.string(),
      audience: z.enum(["recruiters", "investors", "mixed"]),
      target: z.enum(["member", "organization"]),
      pillarSlug: z.string(),
      pillarTitle: z.string(),
      angle: z.string(),
      hook: z.string(),
      valueBullets: z.array(z.string()),
      cta: z.string(),
      hashtags: z.array(z.string())
    }
  },
  async ({ audience, dayOffset, target, pillarSlug }) => {
    const structuredContent = toStructuredRecord(await createBrief({
      audience,
      dayOffset,
      target,
      preferredPillarSlug: pillarSlug
    }));

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(structuredContent, null, 2)
        }
      ],
      structuredContent
    };
  }
);

server.registerTool(
  "draft_daily_post",
  {
    description: "Draft a LinkedIn post aimed at recruiters, investors, or both using your startup profile.",
    inputSchema: {
      audience: z.enum(["recruiters", "investors", "mixed"]).default("mixed"),
      dayOffset: z.number().int().default(0),
      target: z.enum(["member", "organization"]).optional(),
      pillarSlug: z.string().optional(),
      maxCharacters: z.number().int().min(280).max(3000).default(1200),
      useSampling: z.boolean().default(true).describe("Use the connected MCP client's model to improve the post when supported.")
    },
    outputSchema: {
      postingDate: z.string(),
      audience: z.enum(["recruiters", "investors", "mixed"]),
      target: z.enum(["member", "organization"]),
      pillarSlug: z.string(),
      pillarTitle: z.string(),
      angle: z.string(),
      hook: z.string(),
      valueBullets: z.array(z.string()),
      cta: z.string(),
      hashtags: z.array(z.string()),
      postText: z.string(),
      samplingUsed: z.boolean(),
      profileSummary: z.string()
    }
  },
  async ({ audience, dayOffset, target, pillarSlug, maxCharacters, useSampling }) => {
    const structuredContent = toStructuredRecord(await draftPost({
      audience,
      dayOffset,
      target,
      preferredPillarSlug: pillarSlug,
      maxCharacters,
      useSampling
    }));

    return {
      content: [
        {
          type: "text",
          text: structuredContent.postText
        }
      ],
      structuredContent
    };
  }
);

server.registerTool(
  "preview_linkedin_post",
  {
    description: "Build the exact LinkedIn rest/posts payload for a draft without publishing it.",
    inputSchema: {
      accessToken: z.string().optional().describe("Optional access token. Only needed if author URN must be derived from your member profile."),
      target: z.enum(["member", "organization"]).default("member"),
      authorUrn: z.string().optional(),
      postText: z.string().optional().describe("If omitted, the server drafts a fresh post from your profile."),
      audience: z.enum(["recruiters", "investors", "mixed"]).default("mixed"),
      pillarSlug: z.string().optional(),
      maxCharacters: z.number().int().min(280).max(3000).default(1200),
      articleUrl: z.string().url().optional(),
      articleTitle: z.string().optional(),
      articleDescription: z.string().optional()
    },
    outputSchema: {
      authorUrn: z.string(),
      resolvedFrom: z.string(),
      payloadJson: z.string(),
      draftText: z.string()
    }
  },
  async ({ accessToken, target, authorUrn, postText, audience, pillarSlug, maxCharacters, articleUrl, articleTitle, articleDescription }) => {
    const { profile } = await getProfileContext();
    const token = accessToken
      ? { accessToken, tokenRecord: null, source: "argument" as const }
      : await resolveAccessToken(undefined);
    const authoredBy = await resolveAuthorUrn({
      accessToken: token.accessToken,
      explicitAuthorUrn: authorUrn,
      target,
      organizationUrnFromConfig: profile.identity.organizationUrn || config.organizationUrn
    });

    const draft = postText || (await draftPost({
      audience,
      target,
      preferredPillarSlug: pillarSlug,
      maxCharacters,
      useSampling: true
    })).postText;

    const payload = {
      author: authoredBy.authorUrn,
      commentary: draft,
      visibility: "PUBLIC",
      distribution: {
        feedDistribution: "MAIN_FEED",
        targetEntities: [],
        thirdPartyDistributionChannels: []
      },
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false,
      ...(articleUrl
        ? {
            content: {
              article: {
                source: articleUrl,
                title: articleTitle || `More from ${profile.identity.startupName}`,
                description: articleDescription || profile.identity.startupTagline
              }
            }
          }
        : {})
    };

    const structuredContent = {
      authorUrn: authoredBy.authorUrn,
      resolvedFrom: authoredBy.resolvedFrom,
      payloadJson: JSON.stringify(payload, null, 2),
      draftText: draft
    };

    return {
      content: [
        {
          type: "text",
          text: structuredContent.payloadJson
        }
      ],
      structuredContent
    };
  }
);

server.registerTool(
  "publish_linkedin_post",
  {
    description: "Publish a LinkedIn text or article post to your profile or company page, and log it locally.",
    inputSchema: {
      accessToken: z.string().optional(),
      target: z.enum(["member", "organization"]).default("member"),
      authorUrn: z.string().optional(),
      postText: z.string().optional().describe("If omitted, the server drafts a fresh post from your profile."),
      audience: z.enum(["recruiters", "investors", "mixed"]).default("mixed"),
      pillarSlug: z.string().optional(),
      maxCharacters: z.number().int().min(280).max(3000).default(1200),
      articleUrl: z.string().url().optional(),
      articleTitle: z.string().optional(),
      articleDescription: z.string().optional(),
      dryRun: z.boolean().default(false)
    },
    outputSchema: {
      dryRun: z.boolean(),
      postUrn: z.string().nullable(),
      authorUrn: z.string(),
      resolvedFrom: z.string(),
      usedAccessTokenSource: z.string(),
      commentary: z.string()
    }
  },
  async ({ accessToken, target, authorUrn, postText, audience, pillarSlug, maxCharacters, articleUrl, articleTitle, articleDescription, dryRun }) => {
    const { profile } = await getProfileContext();
    const token = await resolveAccessToken(accessToken);
    const authoredBy = await resolveAuthorUrn({
      accessToken: token.accessToken,
      explicitAuthorUrn: authorUrn,
      target,
      organizationUrnFromConfig: profile.identity.organizationUrn || config.organizationUrn
    });

    const draft = postText || (await draftPost({
      audience,
      target,
      preferredPillarSlug: pillarSlug,
      maxCharacters,
      useSampling: true
    })).postText;

    if (dryRun) {
      const structuredContent = {
        dryRun: true,
        postUrn: null,
        authorUrn: authoredBy.authorUrn,
        resolvedFrom: authoredBy.resolvedFrom,
        usedAccessTokenSource: token.source,
        commentary: draft
      };

      return {
        content: [
          {
            type: "text",
            text: "Dry run only. No LinkedIn API call was made."
          }
        ],
        structuredContent
      };
    }

    const result = await linkedin.createPost({
      accessToken: token.accessToken,
      authorUrn: authoredBy.authorUrn,
      commentary: draft,
      articleUrl,
      articleTitle,
      articleDescription
    });

    const hashtags = Array.from(new Set((draft.match(/#[\p{L}\p{N}_]+/gu) || [])));
    await appendPostLog(config.postLogPath, {
      publishedAt: new Date().toISOString(),
      audience,
      target,
      pillarSlug: pillarSlug || "ad-hoc",
      authorUrn: authoredBy.authorUrn,
      postUrn: result.postUrn,
      commentary: draft,
      hashtags,
      articleUrl
    });

    const structuredContent = {
      dryRun: false,
      postUrn: result.postUrn,
      authorUrn: authoredBy.authorUrn,
      resolvedFrom: authoredBy.resolvedFrom,
      usedAccessTokenSource: token.source,
      commentary: draft
    };

    return {
      content: [
        {
          type: "text",
          text: `Published LinkedIn post ${result.postUrn}`
        }
      ],
      structuredContent
    };
  }
);

server.registerTool(
  "refresh_linkedin_token",
  {
    description: "Refresh a stored LinkedIn access token when a refresh token is available.",
    inputSchema: {
      refreshToken: z.string().optional(),
      persistToken: z.boolean().default(true)
    },
    outputSchema: {
      savedTokenPath: z.string().nullable(),
      accessTokenPreview: z.string(),
      refreshTokenPreview: z.string().nullable(),
      accessTokenExpiresAt: z.string().nullable(),
      refreshTokenExpiresAt: z.string().nullable()
    }
  },
  async ({ refreshToken, persistToken }) => {
    const existingToken = await loadStoredToken(config.tokenPath);
    const effectiveRefreshToken = refreshToken || existingToken?.refreshToken;
    if (!effectiveRefreshToken) {
      throw new Error("No refresh token supplied and none is stored locally.");
    }

    const refreshed = await linkedin.refreshAccessToken(effectiveRefreshToken);
    const storedToken = linkedin.toStoredToken(refreshed, existingToken ?? undefined);

    if (persistToken) {
      await saveStoredToken(config.tokenPath, storedToken);
    }

    const structuredContent = {
      savedTokenPath: persistToken ? config.tokenPath : null,
      accessTokenPreview: maskToken(storedToken.accessToken) || "unavailable",
      refreshTokenPreview: maskToken(storedToken.refreshToken) || null,
      accessTokenExpiresAt: storedToken.accessTokenExpiresAt || null,
      refreshTokenExpiresAt: storedToken.refreshTokenExpiresAt || null
    };

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(structuredContent, null, 2)
        }
      ],
      structuredContent
    };
  }
);

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  await server.sendLoggingMessage({
    level: "info",
    data: "linkedin-posting-mcp is ready on stdio."
  });
}

main().catch((error) => {
  console.error("linkedin-posting-mcp failed to start:", error);
  process.exit(1);
});
