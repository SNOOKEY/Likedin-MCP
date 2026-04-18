import type {
  ContentPillar,
  ContentProfile,
  DailyPostBrief,
  DraftedPost,
  PostAudience,
  PostingTarget,
  PublishedPostLogEntry
} from "./types.js";

export interface PlanPostOptions {
  audience: PostAudience;
  dayOffset?: number;
  target?: PostingTarget;
  preferredPillarSlug?: string;
}

function pickBySeed<T>(items: T[], seed: number): T {
  return items[((seed % items.length) + items.length) % items.length] as T;
}

function buildSeed(dayOffset = 0): number {
  const today = new Date();
  const base = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Math.floor(base / 86_400_000) + dayOffset;
}

function normalizeHashtag(tag: string): string {
  return tag.startsWith("#") ? tag : `#${tag.replace(/\s+/g, "")}`;
}

function selectPillar(
  profile: ContentProfile,
  audience: PostAudience,
  recentPosts: PublishedPostLogEntry[],
  preferredPillarSlug: string | undefined,
  seed: number
): ContentPillar {
  if (preferredPillarSlug) {
    const exact = profile.contentPillars.find((pillar) => pillar.slug === preferredPillarSlug);
    if (!exact) {
      throw new Error(`Unknown pillar slug "${preferredPillarSlug}". Check your profile config.`);
    }

    return exact;
  }

  const matching = profile.contentPillars.filter(
    (pillar) => pillar.audiences.includes(audience) || pillar.audiences.includes("mixed")
  );

  const recentPillars = new Set(
    recentPosts
      .slice(-3)
      .map((entry) => entry.pillarSlug)
  );

  const candidates = matching.filter((pillar) => !recentPillars.has(pillar.slug));
  const pool = candidates.length > 0 ? candidates : matching;

  return pickBySeed(pool, seed);
}

function buildHook(profile: ContentProfile, audience: PostAudience, pillar: ContentPillar, angle: string): string {
  if (audience === "investors") {
    return `Builder note from ${profile.identity.startupName}: ${angle}.`;
  }

  if (audience === "recruiters") {
    return `What building ${profile.identity.startupName} is teaching me about execution: ${angle}.`;
  }

  return `Today’s founder update: ${angle}.`;
}

function buildValueBullets(profile: ContentProfile, audience: PostAudience): string[] {
  const narrative = audience === "investors"
    ? profile.positioning.investorNarrative
    : audience === "recruiters"
      ? profile.positioning.recruiterNarrative
      : [...profile.positioning.investorNarrative, ...profile.positioning.recruiterNarrative];

  const combined = [...profile.positioning.proofPoints, ...narrative];
  return Array.from(new Set(combined)).slice(0, 3);
}

function buildCta(profile: ContentProfile, audience: PostAudience): string {
  if (audience === "investors") {
    return `If you invest in focused builders at the ${profile.identity.startupStage} stage, I’d love to compare notes.`;
  }

  if (audience === "recruiters") {
    return "If you recruit for product-minded engineering or founder-style operator roles, I’m open to the right conversation.";
  }

  return profile.voice.ctaStyle;
}

function buildHashtags(profile: ContentProfile, audience: PostAudience, pillar: ContentPillar): string[] {
  const audienceTags = audience === "investors"
    ? ["#venturecapital", "#angelinvesting"]
    : audience === "recruiters"
      ? ["#opentowork", "#hiring"]
      : ["#startups", "#builders"];

  const skillTags = profile.positioning.skillsToHighlight
    .slice(0, 2)
    .map((skill) => normalizeHashtag(skill.toLowerCase().replace(/[^\w]/g, "")));

  return Array.from(
    new Set([
      ...pillar.defaultHashtags.map(normalizeHashtag),
      ...audienceTags,
      ...skillTags
    ])
  ).slice(0, 6);
}

export function buildProfileSummary(profile: ContentProfile): string {
  return [
    `${profile.identity.fullName} is a ${profile.identity.role} based in ${profile.identity.location}.`,
    `${profile.identity.startupName}: ${profile.identity.startupTagline}`,
    `Stage: ${profile.identity.startupStage}`,
    `Mission: ${profile.positioning.mission}`
  ].join(" ");
}

export function planDailyPost(
  profile: ContentProfile,
  recentPosts: PublishedPostLogEntry[],
  options: PlanPostOptions
): DailyPostBrief {
  const seed = buildSeed(options.dayOffset);
  const pillar = selectPillar(profile, options.audience, recentPosts, options.preferredPillarSlug, seed);
  const angle = pickBySeed(pillar.angles, seed + 1);
  const target = options.target ?? profile.identity.defaultPostingTarget;

  return {
    postingDate: new Date(Date.now() + (options.dayOffset ?? 0) * 86_400_000).toISOString().slice(0, 10),
    audience: options.audience,
    target,
    pillarSlug: pillar.slug,
    pillarTitle: pillar.title,
    angle,
    hook: buildHook(profile, options.audience, pillar, angle),
    valueBullets: buildValueBullets(profile, options.audience),
    cta: buildCta(profile, options.audience),
    hashtags: buildHashtags(profile, options.audience, pillar)
  };
}

export function buildFallbackPost(profile: ContentProfile, brief: DailyPostBrief, maxCharacters = 1200): DraftedPost {
  const bodyLines = [
    brief.hook,
    `${profile.identity.startupName} exists because ${profile.positioning.mission}`,
    `Right now I’m focused on ${brief.angle}.`,
    ...brief.valueBullets.map((line) => `- ${line}`),
    brief.cta,
    brief.hashtags.join(" ")
  ];

  let postText = bodyLines.join("\n\n");
  if (postText.length > maxCharacters) {
    postText = [
      brief.hook,
      `Right now I’m focused on ${brief.angle}.`,
      ...brief.valueBullets.slice(0, 2).map((line) => `- ${line}`),
      brief.cta,
      brief.hashtags.join(" ")
    ].join("\n\n");
  }

  if (postText.length > maxCharacters) {
    postText = postText.slice(0, maxCharacters - 3).trimEnd() + "...";
  }

  return {
    ...brief,
    postText,
    samplingUsed: false,
    profileSummary: buildProfileSummary(profile)
  };
}

export function buildSamplingPrompt(profile: ContentProfile, brief: DailyPostBrief, maxCharacters: number): string {
  const lines = [
    "Write one LinkedIn post and return only the final post text.",
    `Audience: ${brief.audience}`,
    `Goal: increase visibility with recruiters and investors while sounding credible, specific, and builder-first.`,
    `Startup: ${profile.identity.startupName} - ${profile.identity.startupTagline}`,
    `Founder role: ${profile.identity.role}`,
    `Mission: ${profile.positioning.mission}`,
    `Theme: ${brief.pillarTitle}`,
    `Angle: ${brief.angle}`,
    `Required hook direction: ${brief.hook}`,
    `Use these proof points if useful: ${brief.valueBullets.join(" | ")}`,
    `Preferred CTA: ${brief.cta}`,
    `Suggested hashtags: ${brief.hashtags.join(" ")}`,
    `Tone words: ${profile.voice.tone.join(", ")}`,
    `Avoid: ${profile.voice.avoid.join(", ")}`,
    `Maximum characters including hashtags: ${maxCharacters}`,
    "Do not invent metrics, customers, funding, partnerships, headcount, or traction.",
    "Keep it natural, readable, and suitable for a founder who can also appeal to recruiters."
  ];

  return lines.join("\n");
}

export function finalizeSampledDraft(
  profile: ContentProfile,
  brief: DailyPostBrief,
  sampledText: string,
  maxCharacters: number
): DraftedPost {
  let postText = sampledText.trim().replace(/^["'`]+|["'`]+$/g, "");

  const hashtagLine = brief.hashtags.join(" ");
  if (!brief.hashtags.every((tag) => postText.includes(tag)) && postText.length + hashtagLine.length + 2 <= maxCharacters) {
    postText = `${postText}\n\n${hashtagLine}`;
  }

  if (postText.length > maxCharacters) {
    postText = buildFallbackPost(profile, brief, maxCharacters).postText;
    return {
      ...brief,
      postText,
      samplingUsed: false,
      profileSummary: buildProfileSummary(profile)
    };
  }

  return {
    ...brief,
    postText,
    samplingUsed: true,
    profileSummary: buildProfileSummary(profile)
  };
}
