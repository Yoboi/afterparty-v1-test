import { z } from 'zod';
import { parsePhoneNumber, isValidPhoneNumber } from 'libphonenumber-js';

export const phoneSchema = z.string().refine(
  (phone) => {
    try {
      // Support international format
      return isValidPhoneNumber(phone);
    } catch {
      return false;
    }
  },
  { message: 'Invalid phone number format' }
);

export const codeSchema = z.string().regex(/^\d{4,8}$/, 'Invalid verification code');

export const sessionIdSchema = z.string().min(20).max(64);

// Normalize phone number to E.164 format
export function normalizePhoneNumber(phone: string): string {
  try {
    const parsed = parsePhoneNumber(phone);
    if (!parsed) {
      throw new Error('Invalid phone number');
    }
    return parsed.format('E.164');
  } catch (error) {
    // If parsing fails, try adding US country code
    if (!phone.startsWith('+')) {
      try {
        const parsed = parsePhoneNumber(phone, 'US');
        if (parsed) {
          return parsed.format('E.164');
        }
      } catch {}
    }
    throw new Error('Invalid phone number format');
  }
}

// Sanitize input to prevent injection attacks
export function sanitizeInput(input: string): string {
  return input
    .trim()
    .replace(/[<>'"]/g, '') // Remove potential HTML/JS injection characters
    .slice(0, 1000); // Limit length
}

// Validate and sanitize request body
export async function validateRequest<T>(
  schema: z.ZodSchema<T>,
  data: unknown
): Promise<T> {
  try {
    return await schema.parseAsync(data);
  } catch (error) {
    if (error instanceof z.ZodError) {
      const issues = error.errors.map(e => e.message).join(', ');
      throw new Error(`Validation failed: ${issues}`);
    }
    throw error;
  }
}