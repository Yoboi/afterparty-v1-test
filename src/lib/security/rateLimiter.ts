import { RateLimiterMemory } from 'rate-limiter-flexible';
import { logger } from '../monitoring/logger';

// Different rate limiters for different purposes
const phoneLimiter = new RateLimiterMemory({
  keyPrefix: 'phone',
  points: 5, // 5 attempts
  duration: 3600, // per hour
  blockDuration: 3600, // block for 1 hour
});

const ipLimiter = new RateLimiterMemory({
  keyPrefix: 'ip',
  points: 20, // 20 requests
  duration: 60, // per minute
  blockDuration: 300, // block for 5 minutes
});

const globalLimiter = new RateLimiterMemory({
  keyPrefix: 'global',
  points: 1000, // 1000 requests
  duration: 60, // per minute
  blockDuration: 60, // block for 1 minute
});

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: Date;
  retryAfter?: number;
}

export async function checkPhoneRateLimit(phone: string): Promise<RateLimitResult> {
  try {
    const result = await phoneLimiter.consume(phone, 1);
    return {
      allowed: true,
      remaining: result.remainingPoints,
      resetAt: new Date(Date.now() + result.msBeforeNext),
    };
  } catch (error: any) {
    logger.warn('Phone rate limit exceeded', { 
      phone: phone.slice(0, -4) + 'xxxx',
      msBeforeNext: error.msBeforeNext,
    });
    
    return {
      allowed: false,
      remaining: 0,
      resetAt: new Date(Date.now() + error.msBeforeNext),
      retryAfter: Math.ceil(error.msBeforeNext / 1000),
    };
  }
}

export async function checkIpRateLimit(ip: string): Promise<RateLimitResult> {
  try {
    const result = await ipLimiter.consume(ip, 1);
    return {
      allowed: true,
      remaining: result.remainingPoints,
      resetAt: new Date(Date.now() + result.msBeforeNext),
    };
  } catch (error: any) {
    logger.warn('IP rate limit exceeded', { 
      ip,
      msBeforeNext: error.msBeforeNext,
    });
    
    return {
      allowed: false,
      remaining: 0,
      resetAt: new Date(Date.now() + error.msBeforeNext),
      retryAfter: Math.ceil(error.msBeforeNext / 1000),
    };
  }
}

export async function checkGlobalRateLimit(): Promise<RateLimitResult> {
  try {
    const result = await globalLimiter.consume('global', 1);
    return {
      allowed: true,
      remaining: result.remainingPoints,
      resetAt: new Date(Date.now() + result.msBeforeNext),
    };
  } catch (error: any) {
    logger.error('Global rate limit exceeded', { 
      msBeforeNext: error.msBeforeNext,
    });
    
    return {
      allowed: false,
      remaining: 0,
      resetAt: new Date(Date.now() + error.msBeforeNext),
      retryAfter: Math.ceil(error.msBeforeNext / 1000),
    };
  }
}

// Reset rate limit for a specific key (useful for testing or admin override)
export async function resetPhoneRateLimit(phone: string): Promise<void> {
  await phoneLimiter.delete(phone);
}

export async function resetIpRateLimit(ip: string): Promise<void> {
  await ipLimiter.delete(ip);
}

// Get current rate limit status
export async function getRateLimitStatus(phone?: string, ip?: string) {
  const status: any = {};
  
  if (phone) {
    try {
      const phoneStatus = await phoneLimiter.get(phone);
      status.phone = {
        consumed: phoneStatus?.consumedPoints || 0,
        remaining: phoneStatus ? 5 - phoneStatus.consumedPoints : 5,
      };
    } catch {}
  }
  
  if (ip) {
    try {
      const ipStatus = await ipLimiter.get(ip);
      status.ip = {
        consumed: ipStatus?.consumedPoints || 0,
        remaining: ipStatus ? 20 - ipStatus.consumedPoints : 20,
      };
    } catch {}
  }
  
  return status;
}