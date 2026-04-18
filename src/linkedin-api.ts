import type {
  AppConfig,
  LinkedInMemberProfile,
  PostingTarget,
  StoredToken,
  TokenExchangeResult
} from "./types.js";

export class LinkedInApiClient {
  constructor(private readonly config: AppConfig) {}

  buildAuthorizationUrl(params?: {
    state?: string;
    scopes?: string[];
  }): string {
    if (!this.config.clientId || !this.config.redirectUri) {
      throw new Error("Missing LINKEDIN_CLIENT_ID or LINKEDIN_REDIRECT_URI in your environment.");
    }

    const scopes = params?.scopes?.length ? params.scopes : this.config.defaultScopes;
    const search = new URLSearchParams({
      response_type: "code",
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
      scope: scopes.join(" ")
    });

    if (params?.state) {
      search.set("state", params.state);
    }

    return `https://www.linkedin.com/oauth/v2/authorization?${search.toString()}`;
  }

  async exchangeCodeForToken(code: string, codeVerifier?: string): Promise<TokenExchangeResult> {
    if (!this.config.clientId || !this.config.clientSecret || !this.config.redirectUri) {
      throw new Error("Missing LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET, or LINKEDIN_REDIRECT_URI.");
    }

    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: this.config.redirectUri,
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret
    });

    if (codeVerifier) {
      body.set("code_verifier", codeVerifier);
    }

    return this.postForm<TokenExchangeResult>("https://www.linkedin.com/oauth/v2/accessToken", body);
  }

  async refreshAccessToken(refreshToken: string): Promise<TokenExchangeResult> {
    if (!this.config.clientId || !this.config.clientSecret || !this.config.redirectUri) {
      throw new Error("Missing LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET, or LINKEDIN_REDIRECT_URI.");
    }

    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      redirect_uri: this.config.redirectUri,
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret
    });

    return this.postForm<TokenExchangeResult>("https://www.linkedin.com/oauth/v2/accessToken", body);
  }

  async getCurrentMemberProfile(accessToken: string): Promise<LinkedInMemberProfile> {
    return this.requestJson<LinkedInMemberProfile>("https://api.linkedin.com/v2/me", {
      headers: this.defaultHeaders(accessToken, false)
    });
  }

  async createPost(params: {
    accessToken: string;
    authorUrn: string;
    commentary: string;
    articleUrl?: string;
    articleTitle?: string;
    articleDescription?: string;
  }): Promise<{ postUrn: string; payload: Record<string, unknown> }> {
    const payload: Record<string, unknown> = {
      author: params.authorUrn,
      commentary: params.commentary,
      visibility: "PUBLIC",
      distribution: {
        feedDistribution: "MAIN_FEED",
        targetEntities: [],
        thirdPartyDistributionChannels: []
      },
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false
    };

    if (params.articleUrl) {
      payload.content = {
        article: {
          source: params.articleUrl,
          title: params.articleTitle || "Read more",
          description: params.articleDescription || "Shared via LinkedIn MCP server"
        }
      };
    }

    const response = await fetch("https://api.linkedin.com/rest/posts", {
      method: "POST",
      headers: {
        ...this.defaultHeaders(params.accessToken, true)
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      throw new Error(await this.buildHttpError(response, "LinkedIn post creation failed"));
    }

    const postUrn = response.headers.get("x-restli-id");
    if (!postUrn) {
      throw new Error("LinkedIn returned success but did not include x-restli-id.");
    }

    return {
      postUrn,
      payload
    };
  }

  async resolveAuthorUrn(params: {
    accessToken: string;
    target: PostingTarget;
    explicitAuthorUrn?: string;
  }): Promise<string> {
    if (params.explicitAuthorUrn) {
      return params.explicitAuthorUrn;
    }

    if (params.target === "organization") {
      const orgUrn = this.config.organizationUrn;
      if (!orgUrn) {
        throw new Error("Organization posting requested but LINKEDIN_ORGANIZATION_URN is not configured.");
      }

      return orgUrn;
    }

    const profile = await this.getCurrentMemberProfile(params.accessToken);
    return `urn:li:person:${profile.id}`;
  }

  toStoredToken(token: TokenExchangeResult, existing?: StoredToken): StoredToken {
    const now = new Date();
    const accessTokenExpiresAt = token.expires_in
      ? new Date(now.getTime() + token.expires_in * 1_000).toISOString()
      : existing?.accessTokenExpiresAt;
    const refreshTokenExpiresAt = token.refresh_token_expires_in
      ? new Date(now.getTime() + token.refresh_token_expires_in * 1_000).toISOString()
      : existing?.refreshTokenExpiresAt;

    return {
      accessToken: token.access_token,
      accessTokenExpiresAt,
      refreshToken: token.refresh_token || existing?.refreshToken,
      refreshTokenExpiresAt,
      scope: token.scope ? token.scope.split(/\s+/).filter(Boolean) : existing?.scope,
      tokenType: token.token_type || existing?.tokenType,
      updatedAt: now.toISOString()
    };
  }

  isExpired(isoTimestamp?: string): boolean {
    if (!isoTimestamp) {
      return false;
    }

    return new Date(isoTimestamp).getTime() <= Date.now();
  }

  private defaultHeaders(accessToken: string, includeJsonContentType: boolean): HeadersInit {
    return {
      Authorization: `Bearer ${accessToken}`,
      "X-Restli-Protocol-Version": "2.0.0",
      "Linkedin-Version": this.config.version,
      ...(includeJsonContentType ? { "Content-Type": "application/json" } : {})
    };
  }

  private async postForm<T>(url: string, body: URLSearchParams): Promise<T> {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body
    });

    if (!response.ok) {
      throw new Error(await this.buildHttpError(response, "LinkedIn OAuth request failed"));
    }

    return response.json() as Promise<T>;
  }

  private async requestJson<T>(url: string, init: RequestInit): Promise<T> {
    const response = await fetch(url, init);
    if (!response.ok) {
      throw new Error(await this.buildHttpError(response, "LinkedIn API request failed"));
    }

    return response.json() as Promise<T>;
  }

  private async buildHttpError(response: Response, prefix: string): Promise<string> {
    const text = await response.text();
    let parsedMessage = text;
    try {
      const json = JSON.parse(text) as Record<string, unknown>;
      parsedMessage = String(
        json.message ||
        json.error_description ||
        json.error ||
        text
      );
    } catch {
      // Keep raw text when JSON parsing fails.
    }

    return `${prefix} (${response.status} ${response.statusText}): ${parsedMessage}`;
  }
}
