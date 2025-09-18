import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { normalizePhoneNumber, phoneSchema, codeSchema } from '@/lib/security/validation';
import { checkIpRateLimit } from '@/lib/security/rateLimiter';
import { memoryStorage } from '@/lib/storage/memory';
import { twilioClient } from '@/lib/twilio/client';
import { twilioConfig } from '@/lib/twilio/config';
import { logger } from '@/lib/monitoring/logger';
import { nanoid } from 'nanoid';
import jwt from 'jsonwebtoken';

const requestSchema = z.object({
  phone: phoneSchema,
  code: codeSchema,
});

const JWT_SECRET = process.env.JWT_SECRET || 'afterparty-secret-key-change-in-production';

export async function POST(request: NextRequest) {
  const requestId = nanoid(10);
  const startTime = Date.now();
  
  try {
    // Get client IP
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0] || 
                request.headers.get('x-real-ip') || 
                'unknown';
    
    logger.info('Verify code request', { requestId, ip });
    
    // Check IP rate limit
    const ipRateLimit = await checkIpRateLimit(ip);
    if (!ipRateLimit.allowed) {
      return NextResponse.json(
        { 
          error: 'Too many requests', 
          retryAfter: ipRateLimit.retryAfter 
        },
        { 
          status: 429,
          headers: {
            'Retry-After': String(ipRateLimit.retryAfter || 60),
          },
        }
      );
    }
    
    // Parse and validate request body
    const body = await request.json();
    const { phone: rawPhone, code } = await requestSchema.parseAsync(body);
    
    // Normalize phone number
    const phone = normalizePhoneNumber(rawPhone);
    
    // If using Twilio Verify service, verify through Twilio
    if (twilioConfig.verifyServiceSid) {
      const isValid = await twilioClient.verifyCode(phone, code);
      
      if (!isValid) {
        logger.warn('Invalid verification code (Twilio Verify)', {
          requestId,
          phone: phone.slice(0, -4) + 'xxxx',
        });
        
        return NextResponse.json(
          { error: 'Invalid verification code' },
          { status: 400 }
        );
      }
    } else {
      // Otherwise, verify against stored code
      const storedCode = await memoryStorage.getVerificationCode(phone);
      
      if (!storedCode) {
        logger.warn('No verification code found', {
          requestId,
          phone: phone.slice(0, -4) + 'xxxx',
        });
        
        return NextResponse.json(
          { error: 'Verification code expired or not found' },
          { status: 400 }
        );
      }
      
      // Check attempts
      if (storedCode.attempts >= twilioConfig.maxVerificationAttempts) {
        logger.warn('Too many verification attempts', {
          requestId,
          phone: phone.slice(0, -4) + 'xxxx',
          attempts: storedCode.attempts,
        });
        
        await memoryStorage.deleteVerificationCode(phone);
        
        return NextResponse.json(
          { error: 'Too many verification attempts. Please request a new code.' },
          { status: 400 }
        );
      }
      
      // Verify code
      if (storedCode.code !== code) {
        const attempts = await memoryStorage.incrementVerificationAttempts(phone);
        
        logger.warn('Invalid verification code', {
          requestId,
          phone: phone.slice(0, -4) + 'xxxx',
          attempts,
        });
        
        const remainingAttempts = twilioConfig.maxVerificationAttempts - attempts;
        
        return NextResponse.json(
          { 
            error: 'Invalid verification code',
            remainingAttempts,
          },
          { status: 400 }
        );
      }
    }
    
    // Code is valid - delete it to prevent reuse
    await memoryStorage.deleteVerificationCode(phone);
    
    // Create session
    const session = await memoryStorage.createSession(
      phone,
      7 * 24 * 60 * 60 * 1000 // 7 days
    );
    
    // Generate JWT token
    const token = jwt.sign(
      {
        sessionId: session.id,
        phone: phone,
        verified: true,
      },
      JWT_SECRET,
      {
        expiresIn: '7d',
        issuer: 'afterparty',
      }
    );
    
    const duration = Date.now() - startTime;
    logger.info('Verify code successful', {
      requestId,
      phone: phone.slice(0, -4) + 'xxxx',
      sessionId: session.id,
      duration,
    });
    
    // Set cookie with token
    const response = NextResponse.json(
      { 
        success: true,
        message: 'Phone verified successfully',
        sessionId: session.id,
        token,
      },
      {
        headers: {
          'X-Request-Id': requestId,
        },
      }
    );
    
    // Set secure cookie
    response.cookies.set('afterparty_token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60, // 7 days
      path: '/',
    });
    
    return response;
  } catch (error: any) {
    const duration = Date.now() - startTime;
    logger.error('Verify code failed', {
      requestId,
      error: error.message,
      stack: error.stack,
      duration,
    });
    
    // Handle specific errors
    if (error.message.includes('Invalid phone number')) {
      return NextResponse.json(
        { error: 'Invalid phone number format' },
        { status: 400 }
      );
    }
    
    if (error.message.includes('Validation failed')) {
      return NextResponse.json(
        { error: error.message },
        { status: 400 }
      );
    }
    
    // Generic error response
    return NextResponse.json(
      { error: 'Failed to verify code' },
      { status: 500 }
    );
  }
}

// Handle OPTIONS for CORS
export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 200,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age': '86400',
    },
  });
}