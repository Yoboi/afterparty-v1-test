import { nanoid } from 'nanoid';
import { StorageAdapter, VerificationCode, UserSession, RateLimitEntry } from './interface';

class MemoryStorage implements StorageAdapter {
  private verificationCodes: Map<string, VerificationCode>;
  private sessions: Map<string, UserSession>;
  private rateLimits: Map<string, RateLimitEntry>;
  private cleanupInterval: NodeJS.Timeout | null = null;
  private maxSize = 100000; // Maximum entries before LRU eviction

  constructor() {
    this.verificationCodes = new Map();
    this.sessions = new Map();
    this.rateLimits = new Map();
    this.startCleanupJob();
  }

  private startCleanupJob() {
    // Run cleanup every 5 minutes
    this.cleanupInterval = setInterval(() => {
      this.cleanupExpired();
    }, 5 * 60 * 1000);
  }

  async setVerificationCode(phone: string, code: string, ttl: number): Promise<void> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttl);
    
    // Implement LRU eviction if needed
    if (this.verificationCodes.size >= this.maxSize) {
      const oldestKey = this.verificationCodes.keys().next().value;
      if (oldestKey) this.verificationCodes.delete(oldestKey);
    }

    this.verificationCodes.set(phone, {
      phone,
      code,
      attempts: 0,
      createdAt: now,
      expiresAt,
    });
  }

  async getVerificationCode(phone: string): Promise<VerificationCode | null> {
    const code = this.verificationCodes.get(phone);
    if (!code) return null;
    
    // Check if expired
    if (new Date() > code.expiresAt) {
      this.verificationCodes.delete(phone);
      return null;
    }
    
    return code;
  }

  async deleteVerificationCode(phone: string): Promise<void> {
    this.verificationCodes.delete(phone);
  }

  async incrementVerificationAttempts(phone: string): Promise<number> {
    const code = await this.getVerificationCode(phone);
    if (!code) return 0;
    
    code.attempts += 1;
    this.verificationCodes.set(phone, code);
    return code.attempts;
  }

  async createSession(phone: string, ttl: number): Promise<UserSession> {
    const now = new Date();
    const session: UserSession = {
      id: nanoid(32),
      phone,
      verified: true,
      createdAt: now,
      expiresAt: new Date(now.getTime() + ttl),
    };
    
    // Implement LRU eviction if needed
    if (this.sessions.size >= this.maxSize) {
      const oldestKey = this.sessions.keys().next().value;
      if (oldestKey) this.sessions.delete(oldestKey);
    }
    
    this.sessions.set(session.id, session);
    return session;
  }

  async getSession(sessionId: string): Promise<UserSession | null> {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    
    // Check if expired
    if (new Date() > session.expiresAt) {
      this.sessions.delete(sessionId);
      return null;
    }
    
    return session;
  }

  async deleteSession(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId);
  }

  async updateSession(sessionId: string, data: Partial<UserSession>): Promise<void> {
    const session = await this.getSession(sessionId);
    if (!session) return;
    
    this.sessions.set(sessionId, { ...session, ...data });
  }

  async checkRateLimit(key: string, maxAttempts: number, windowMs: number): Promise<boolean> {
    const entry = await this.getRateLimitInfo(key);
    if (!entry) return true;
    
    // Check if window has expired
    if (new Date() > entry.resetAt) {
      this.rateLimits.delete(key);
      return true;
    }
    
    return entry.attempts < maxAttempts;
  }

  async incrementRateLimit(key: string, windowMs: number): Promise<number> {
    const now = new Date();
    let entry = await this.getRateLimitInfo(key);
    
    if (!entry || now > entry.resetAt) {
      // Create new entry
      entry = {
        key,
        attempts: 1,
        resetAt: new Date(now.getTime() + windowMs),
      };
      this.rateLimits.set(key, entry);
      return 1;
    }
    
    // Increment existing
    entry.attempts += 1;
    this.rateLimits.set(key, entry);
    return entry.attempts;
  }

  async getRateLimitInfo(key: string): Promise<RateLimitEntry | null> {
    const entry = this.rateLimits.get(key);
    if (!entry) return null;
    
    // Check if expired
    if (new Date() > entry.resetAt) {
      this.rateLimits.delete(key);
      return null;
    }
    
    return entry;
  }

  async cleanupExpired(): Promise<void> {
    const now = new Date();
    let cleanedCount = 0;
    
    // Cleanup verification codes
    for (const [phone, code] of this.verificationCodes.entries()) {
      if (now > code.expiresAt) {
        this.verificationCodes.delete(phone);
        cleanedCount++;
      }
    }
    
    // Cleanup sessions
    for (const [id, session] of this.sessions.entries()) {
      if (now > session.expiresAt) {
        this.sessions.delete(id);
        cleanedCount++;
      }
    }
    
    // Cleanup rate limits
    for (const [key, entry] of this.rateLimits.entries()) {
      if (now > entry.resetAt) {
        this.rateLimits.delete(key);
        cleanedCount++;
      }
    }
    
    if (cleanedCount > 0) {
      console.log(`[MemoryStorage] Cleaned up ${cleanedCount} expired entries`);
    }
  }

  async isHealthy(): Promise<boolean> {
    try {
      // Check if storage is not overloaded
      const totalEntries = this.verificationCodes.size + this.sessions.size + this.rateLimits.size;
      return totalEntries < this.maxSize * 3; // Allow 3x max size across all maps
    } catch {
      return false;
    }
  }

  // Cleanup method for graceful shutdown
  destroy() {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
  }
}

// Export singleton instance
export const memoryStorage = new MemoryStorage();
export default memoryStorage;