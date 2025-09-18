export const twilioConfig = {
  accountSid: process.env.TWILIO_ACCOUNT_SID || '',
  authToken: process.env.TWILIO_AUTH_TOKEN || '',
  verifyServiceSid: process.env.TWILIO_VERIFY_SERVICE_SID || '',
  phoneNumbers: (process.env.TWILIO_PHONE_NUMBERS || '').split(',').filter(Boolean),
  
  // Rate limiting
  maxSmsPerPhonePerHour: 5,
  maxSmsPerIpPerHour: 20,
  
  // Message settings
  codeLength: 6,
  codeExpiryMinutes: 10,
  maxVerificationAttempts: 5,
  
  // Queue settings
  maxConcurrentSends: 10,
  retryAttempts: 3,
  retryDelayMs: 1000,
  
  // Circuit breaker
  errorThreshold: 0.5, // 50% error rate
  errorThresholdWindow: 60000, // 1 minute
  circuitBreakerResetTime: 300000, // 5 minutes
};