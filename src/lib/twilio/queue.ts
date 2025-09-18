import PQueue from 'p-queue';
import { twilioClient } from './client';
import { logger } from '../monitoring/logger';
import { twilioConfig } from './config';

interface QueuedMessage {
  id: string;
  to: string;
  body?: string;
  type: 'sms' | 'verification';
  priority: number;
  retryCount: number;
  createdAt: Date;
}

class MessageQueue {
  private queue: PQueue;
  private processing: Map<string, QueuedMessage> = new Map();
  
  constructor() {
    this.queue = new PQueue({
      concurrency: twilioConfig.maxConcurrentSends,
      interval: 1000, // 1 second
      intervalCap: 10, // Max 10 messages per second
    });
    
    this.setupEventHandlers();
  }
  
  private setupEventHandlers() {
    this.queue.on('active', () => {
      logger.info('Queue processing', {
        size: this.queue.size,
        pending: this.queue.pending,
      });
    });
    
    this.queue.on('idle', () => {
      logger.info('Queue idle');
    });
    
    this.queue.on('error', (error) => {
      logger.error('Queue error', { error });
    });
  }
  
  async addSMS(to: string, body: string, priority = 5): Promise<string> {
    const message: QueuedMessage = {
      id: `sms_${Date.now()}_${Math.random()}`,
      to,
      body,
      type: 'sms',
      priority,
      retryCount: 0,
      createdAt: new Date(),
    };
    
    this.processing.set(message.id, message);
    
    await this.queue.add(
      async () => this.processSMS(message),
      { priority }
    );
    
    return message.id;
  }
  
  async addVerification(to: string, priority = 10): Promise<string> {
    const message: QueuedMessage = {
      id: `verify_${Date.now()}_${Math.random()}`,
      to,
      type: 'verification',
      priority,
      retryCount: 0,
      createdAt: new Date(),
    };
    
    this.processing.set(message.id, message);
    
    await this.queue.add(
      async () => this.processVerification(message),
      { priority }
    );
    
    return message.id;
  }
  
  private async processSMS(message: QueuedMessage) {
    try {
      await twilioClient.sendSMS(message.to, message.body!);
      this.processing.delete(message.id);
      
      logger.info('SMS processed from queue', {
        id: message.id,
        to: message.to.slice(0, -4) + 'xxxx',
      });
    } catch (error: any) {
      logger.error('Failed to process SMS from queue', {
        id: message.id,
        error: error.message,
      });
      
      // Retry logic
      if (message.retryCount < twilioConfig.retryAttempts) {
        message.retryCount++;
        message.priority = Math.max(1, message.priority - 1); // Increase priority on retry
        
        // Re-queue with delay
        setTimeout(() => {
          this.queue.add(
            async () => this.processSMS(message),
            { priority: message.priority }
          );
        }, twilioConfig.retryDelayMs * Math.pow(2, message.retryCount));
      } else {
        this.processing.delete(message.id);
        logger.error('SMS permanently failed after retries', {
          id: message.id,
          to: message.to.slice(0, -4) + 'xxxx',
        });
      }
    }
  }
  
  private async processVerification(message: QueuedMessage) {
    try {
      await twilioClient.sendVerificationCode(message.to);
      this.processing.delete(message.id);
      
      logger.info('Verification processed from queue', {
        id: message.id,
        to: message.to.slice(0, -4) + 'xxxx',
      });
    } catch (error: any) {
      logger.error('Failed to process verification from queue', {
        id: message.id,
        error: error.message,
      });
      
      // Retry logic
      if (message.retryCount < twilioConfig.retryAttempts) {
        message.retryCount++;
        message.priority = Math.max(1, message.priority - 1);
        
        // Re-queue with delay
        setTimeout(() => {
          this.queue.add(
            async () => this.processVerification(message),
            { priority: message.priority }
          );
        }, twilioConfig.retryDelayMs * Math.pow(2, message.retryCount));
      } else {
        this.processing.delete(message.id);
        logger.error('Verification permanently failed after retries', {
          id: message.id,
          to: message.to.slice(0, -4) + 'xxxx',
        });
      }
    }
  }
  
  getStatus() {
    return {
      queueSize: this.queue.size,
      pending: this.queue.pending,
      processing: this.processing.size,
      isPaused: this.queue.isPaused,
    };
  }
  
  async pause() {
    this.queue.pause();
    logger.info('Message queue paused');
  }
  
  async resume() {
    this.queue.start();
    logger.info('Message queue resumed');
  }
  
  async clear() {
    await this.queue.clear();
    this.processing.clear();
    logger.info('Message queue cleared');
  }
  
  async waitForIdle() {
    await this.queue.onIdle();
  }
}

export const messageQueue = new MessageQueue();
export default messageQueue;