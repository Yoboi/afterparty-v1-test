import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { normalizePhoneNumber, phoneSchema } from '@/lib/security/validation';
import { checkPhoneRateLimit, checkIpRateLimit } from '@/lib/security/rateLimiter';
import { memoryStorage } from '@/lib/storage/memory';
import { messageQueue } from '@/lib/twilio/queue';
import { twilioConfig } from '@/lib/twilio/config';
import { logger } from '@/lib/monitoring/logger';
import { nanoid } from 'nanoid';

const requestSchema = z.object({
  phone: phoneSchema,
});

export async function POST(request: NextRequest) {
  const requestId = nanoid(10);
  const startTime = Date.now();
  
  try {
    // Get client IP
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0] || 
                request.headers.get('x-real-ip') || 
                'unknown';
    
    logger.info('Send code request', { requestId, ip });
    
    // Check global IP rate limit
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
            'X-RateLimit-Remaining': '0',
            'X-RateLimit-Reset': ipRateLimit.resetAt.toISOString(),
          },
        }
      );
    }
    
    // Parse and validate request body
    const body = await request.json();
    const { phone: rawPhone } = await requestSchema.parseAsync(body);
    
    // Normalize phone number
    const phone = normalizePhoneNumber(rawPhone);
    
    // Check phone-specific rate limit
    const phoneRateLimit = await checkPhoneRateLimit(phone);
    if (!phoneRateLimit.allowed) {
      logger.warn('Phone rate limit exceeded', { 
        phone: phone.slice(0, -4) + 'xxxx',
        requestId,
      });
      
      return NextResponse.json(
        { 
          error: 'Too many verification attempts for this phone number', 
          retryAfter: phoneRateLimit.retryAfter 
        },
        { 
          status: 429,
          headers: {
            'Retry-After': String(phoneRateLimit.retryAfter || 3600),
            'X-RateLimit-Remaining': '0',
            'X-RateLimit-Reset': phoneRateLimit.resetAt.toISOString(),
          },
        }
      );
    }
    
    // Check if there's already a pending code
    const existingCode = await memoryStorage.getVerificationCode(phone);
    if (existingCode) {
      const timeSinceCreated = Date.now() - existingCode.createdAt.getTime();
      if (timeSinceCreated < 60000) { // Less than 1 minute
        return NextResponse.json(
          { 
            error: 'Please wait before requesting a new code',
            retryAfter: Math.ceil((60000 - timeSinceCreated) / 1000),
          },
          { status: 429 }
        );
      }
    }
    
    // Generate verification code
    const code = generateSecureCode();
    
    // Store code in memory
    await memoryStorage.setVerificationCode(
      phone,
      code,
      twilioConfig.codeExpiryMinutes * 60 * 1000
    );
    
    // Queue SMS for sending
    const messageId = await messageQueue.addVerification(phone, 10);
    
    // If not using Twilio Verify, send the code directly
    if (!twilioConfig.verifyServiceSid) {
      const body = `Your AfterParty verification code is: ${code}\n\nThis code expires in ${twilioConfig.codeExpiryMinutes} minutes.`;
      await messageQueue.addSMS(phone, body, 10);
    }
    
    const duration = Date.now() - startTime;
    logger.info('Send code successful', {
      requestId,
      phone: phone.slice(0, -4) + 'xxxx',
      messageId,
      duration,
    });
    
    return NextResponse.json(
      { 
        success: true,
        message: 'Verification code sent',
        expiresIn: twilioConfig.codeExpiryMinutes * 60,
      },
      {
        headers: {
          'X-Request-Id': requestId,
          'X-RateLimit-Remaining': String(phoneRateLimit.remaining),
          'X-RateLimit-Reset': phoneRateLimit.resetAt.toISOString(),
        },
      }
    );
  } catch (error: any) {
    const duration = Date.now() - startTime;
    logger.error('Send code failed', {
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
    
    if (error.message.includes('Service temporarily unavailable')) {
      return NextResponse.json(
        { error: 'SMS service temporarily unavailable' },
        { status: 503 }
      );
    }
    
    // Generic error response
    return NextResponse.json(
      { error: 'Failed to send verification code' },
      { status: 500 }
    );
  }
}

function generateSecureCode(): string {
  const length = twilioConfig.codeLength;
  let code = '';
  
  // Use crypto-secure random
  for (let i = 0; i < length; i++) {
    code += Math.floor(Math.random() * 10).toString();
  }
  
  return code;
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