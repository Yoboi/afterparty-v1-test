import twilio from 'twilio';
import { twilioConfig } from './config';
import { logger } from '../monitoring/logger';

class TwilioClient {
  private client: twilio.Twilio | null = null;
  private isInitialized = false;
  private phoneNumberIndex = 0;
  private circuitBreakerState: 'CLOSED' | 'OPEN' | 'HALF_OPEN' = 'CLOSED';
  private errorCount = 0;
  private successCount = 0;
  private lastErrorTime = 0;
  private circuitOpenedAt = 0;

  initialize() {
    if (this.isInitialized) return;
    
    const { accountSid, authToken } = twilioConfig;
    
    if (!accountSid || !authToken) {
      throw new Error('Twilio credentials not configured');
    }
    
    this.client = twilio(accountSid, authToken);
    this.isInitialized = true;
    logger.info('Twilio client initialized');
  }

  private checkCircuitBreaker(): boolean {
    const now = Date.now();
    
    if (this.circuitBreakerState === 'OPEN') {
      // Check if we should try half-open
      if (now - this.circuitOpenedAt > twilioConfig.circuitBreakerResetTime) {
        this.circuitBreakerState = 'HALF_OPEN';
        logger.info('Circuit breaker entering HALF_OPEN state');
      } else {
        return false;
      }
    }
    
    // Calculate error rate
    const total = this.errorCount + this.successCount;
    if (total > 10) { // Minimum sample size
      const errorRate = this.errorCount / total;
      
      if (errorRate > twilioConfig.errorThreshold) {
        this.circuitBreakerState = 'OPEN';
        this.circuitOpenedAt = now;
        logger.error('Circuit breaker OPEN due to high error rate', { errorRate });
        return false;
      }
    }
    
    // Reset counters periodically
    if (now - this.lastErrorTime > twilioConfig.errorThresholdWindow) {
      this.errorCount = 0;
      this.successCount = 0;
    }
    
    return true;
  }

  private recordSuccess() {
    this.successCount++;
    if (this.circuitBreakerState === 'HALF_OPEN') {
      this.circuitBreakerState = 'CLOSED';
      this.errorCount = 0;
      this.successCount = 0;
      logger.info('Circuit breaker CLOSED after successful request');
    }
  }

  private recordError() {
    this.errorCount++;
    this.lastErrorTime = Date.now();
    
    if (this.circuitBreakerState === 'HALF_OPEN') {
      this.circuitBreakerState = 'OPEN';
      this.circuitOpenedAt = Date.now();
      logger.error('Circuit breaker reopened after failure in HALF_OPEN state');
    }
  }

  private getNextPhoneNumber(): string | null {
    const { phoneNumbers } = twilioConfig;
    if (phoneNumbers.length === 0) return null;
    
    // Round-robin through available numbers
    const number = phoneNumbers[this.phoneNumberIndex % phoneNumbers.length];
    this.phoneNumberIndex++;
    return number;
  }

  async sendSMS(to: string, body: string, retryCount = 0): Promise<boolean> {
    this.initialize();
    
    // Check circuit breaker
    if (!this.checkCircuitBreaker()) {
      logger.error('Circuit breaker is OPEN, refusing SMS send', { to });
      throw new Error('Service temporarily unavailable');
    }
    
    const from = this.getNextPhoneNumber();
    if (!from) {
      logger.error('No Twilio phone numbers configured');
      throw new Error('SMS service not configured');
    }
    
    try {
      const message = await this.client!.messages.create({
        body,
        from,
        to,
      });
      
      logger.info('SMS sent successfully', {
        to: to.slice(0, -4) + 'xxxx', // Partially redact for privacy
        messageId: message.sid,
        from,
      });
      
      this.recordSuccess();
      return true;
    } catch (error: any) {
      this.recordError();
      
      logger.error('Failed to send SMS', {
        error: error.message,
        to: to.slice(0, -4) + 'xxxx',
        retryCount,
      });
      
      // Retry logic with exponential backoff
      if (retryCount < twilioConfig.retryAttempts) {
        const delay = twilioConfig.retryDelayMs * Math.pow(2, retryCount);
        await new Promise(resolve => setTimeout(resolve, delay));
        return this.sendSMS(to, body, retryCount + 1);
      }
      
      throw error;
    }
  }

  async sendVerificationCode(to: string): Promise<boolean> {
    this.initialize();
    
    // Check circuit breaker
    if (!this.checkCircuitBreaker()) {
      logger.error('Circuit breaker is OPEN, refusing verification send', { to });
      throw new Error('Service temporarily unavailable');
    }
    
    const { verifyServiceSid } = twilioConfig;
    
    if (!verifyServiceSid) {
      // Fallback to regular SMS if Verify service not configured
      const code = this.generateCode();
      const body = `Your AfterParty verification code is: ${code}`;
      return this.sendSMS(to, body);
    }
    
    try {
      const verification = await this.client!.verify
        .v2.services(verifyServiceSid)
        .verifications.create({
          to,
          channel: 'sms',
        });
      
      logger.info('Verification code sent via Twilio Verify', {
        to: to.slice(0, -4) + 'xxxx',
        status: verification.status,
      });
      
      this.recordSuccess();
      return verification.status === 'pending';
    } catch (error: any) {
      this.recordError();
      
      logger.error('Failed to send verification code', {
        error: error.message,
        to: to.slice(0, -4) + 'xxxx',
      });
      
      // Fallback to regular SMS
      if (error.code === 20003 || error.code === 20404) {
        logger.info('Falling back to regular SMS for verification');
        const code = this.generateCode();
        const body = `Your AfterParty verification code is: ${code}`;
        return this.sendSMS(to, body);
      }
      
      throw error;
    }
  }

  async verifyCode(to: string, code: string): Promise<boolean> {
    this.initialize();
    
    const { verifyServiceSid } = twilioConfig;
    
    if (!verifyServiceSid) {
      // If not using Twilio Verify, validation happens elsewhere
      return true;
    }
    
    try {
      const verificationCheck = await this.client!.verify
        .v2.services(verifyServiceSid)
        .verificationChecks.create({
          to,
          code,
        });
      
      logger.info('Verification check result', {
        to: to.slice(0, -4) + 'xxxx',
        status: verificationCheck.status,
      });
      
      return verificationCheck.status === 'approved';
    } catch (error: any) {
      logger.error('Failed to verify code', {
        error: error.message,
        to: to.slice(0, -4) + 'xxxx',
      });
      
      return false;
    }
  }

  private generateCode(): string {
    const { codeLength } = twilioConfig;
    const digits = '0123456789';
    let code = '';
    
    for (let i = 0; i < codeLength; i++) {
      code += digits[Math.floor(Math.random() * digits.length)];
    }
    
    return code;
  }

  getHealthStatus() {
    return {
      initialized: this.isInitialized,
      circuitBreaker: this.circuitBreakerState,
      errorRate: this.errorCount + this.successCount > 0 
        ? this.errorCount / (this.errorCount + this.successCount) 
        : 0,
      phoneNumbers: twilioConfig.phoneNumbers.length,
    };
  }
}

export const twilioClient = new TwilioClient();
export default twilioClient;