import { NextRequest, NextResponse } from 'next/server';
import { memoryStorage } from '@/lib/storage/memory';
import { twilioClient } from '@/lib/twilio/client';
import { messageQueue } from '@/lib/twilio/queue';
import { getRateLimitStatus } from '@/lib/security/rateLimiter';
import { logger } from '@/lib/monitoring/logger';
import jwt from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET || 'afterparty-secret-key-change-in-production';

export async function GET(request: NextRequest) {
  try {
    // Get auth token from cookie or header
    const token = request.cookies.get('afterparty_token')?.value ||
                  request.headers.get('authorization')?.replace('Bearer ', '');
    
    let sessionInfo = null;
    
    if (token) {
      try {
        const decoded = jwt.verify(token, JWT_SECRET) as any;
        const session = await memoryStorage.getSession(decoded.sessionId);
        
        if (session) {
          sessionInfo = {
            sessionId: session.id,
            phone: session.phone.slice(0, -4) + 'xxxx', // Partially redact
            verified: session.verified,
            createdAt: session.createdAt,
            expiresAt: session.expiresAt,
          };
        }
      } catch (error) {
        logger.debug('Invalid token in status check', { error });
      }
    }
    
    // Get system health status
    const storageHealth = await memoryStorage.isHealthy();
    const twilioHealth = twilioClient.getHealthStatus();
    const queueStatus = messageQueue.getStatus();
    
    // Get IP for rate limit status
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0] || 
                request.headers.get('x-real-ip') || 
                'unknown';
    
    const rateLimitStatus = await getRateLimitStatus(undefined, ip);
    
    const status = {
      healthy: storageHealth && twilioHealth.initialized,
      timestamp: new Date().toISOString(),
      session: sessionInfo,
      services: {
        storage: {
          healthy: storageHealth,
        },
        twilio: twilioHealth,
        queue: queueStatus,
        rateLimit: rateLimitStatus,
      },
      environment: process.env.NODE_ENV,
    };
    
    return NextResponse.json(status);
  } catch (error: any) {
    logger.error('Status check failed', {
      error: error.message,
      stack: error.stack,
    });
    
    return NextResponse.json(
      { 
        healthy: false,
        error: 'Failed to get status',
        timestamp: new Date().toISOString(),
      },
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
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age': '86400',
    },
  });
}