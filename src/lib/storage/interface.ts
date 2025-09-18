export interface VerificationCode {
  phone: string;
  code: string;
  attempts: number;
  createdAt: Date;
  expiresAt: Date;
  metadata?: Record<string, any>;
}

export interface UserSession {
  id: string;
  phone: string;
  verified: boolean;
  createdAt: Date;
  expiresAt: Date;
  metadata?: Record<string, any>;
}

export interface RateLimitEntry {
  key: string;
  attempts: number;
  resetAt: Date;
}

export interface StorageAdapter {
  // Verification codes
  setVerificationCode(phone: string, code: string, ttl: number): Promise<void>;
  getVerificationCode(phone: string): Promise<VerificationCode | null>;
  deleteVerificationCode(phone: string): Promise<void>;
  incrementVerificationAttempts(phone: string): Promise<number>;
  
  // User sessions
  createSession(phone: string, ttl: number): Promise<UserSession>;
  getSession(sessionId: string): Promise<UserSession | null>;
  deleteSession(sessionId: string): Promise<void>;
  updateSession(sessionId: string, data: Partial<UserSession>): Promise<void>;
  
  // Rate limiting
  checkRateLimit(key: string, maxAttempts: number, windowMs: number): Promise<boolean>;
  incrementRateLimit(key: string, windowMs: number): Promise<number>;
  getRateLimitInfo(key: string): Promise<RateLimitEntry | null>;
  
  // Cleanup
  cleanupExpired(): Promise<void>;
  
  // Health check
  isHealthy(): Promise<boolean>;
}