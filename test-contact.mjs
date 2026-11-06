// Focused contact form test — no dev server, direct route handler invocation
import { POST } from './src/app/api/contact/route.ts';

async function testContactDelivery() {
  console.log('=== Contact Form Tests ===\n');
  
  const tests = [
    {
      name: 'Missing configuration (503)',
      env: {},
      body: { name: 'Test User', email: 'test@example.com', message: 'Test message' },
      expectedStatus: 503,
      expectedError: 'delivery_not_configured'
    },
    {
      name: 'Invalid email',
      env: { RESEND_API_KEY: 'test', WITNESS_CONTACT_EMAIL_FROM: 'test@test.com', WITNESS_CONTACT_EMAIL_TO: 'owner@test.com' },
      body: { name: 'Test', email: 'not-an-email', message: 'Test' },
      expectedStatus: 400,
      expectedError: 'validation_error'
    },
    {
      name: 'Name too long',
      env: { RESEND_API_KEY: 'test', WITNESS_CONTACT_EMAIL_FROM: 'test@test.com', WITNESS_CONTACT_EMAIL_TO: 'owner@test.com' },
      body: { name: 'a'.repeat(101), email: 'test@example.com', message: 'Test' },
      expectedStatus: 400,
      expectedError: 'validation_error'
    },
    {
      name: 'Message too long',
      env: { RESEND_API_KEY: 'test', WITNESS_CONTACT_EMAIL_FROM: 'test@test.com', WITNESS_CONTACT_EMAIL_TO: 'owner@test.com' },
      body: { name: 'Test', email: 'test@example.com', message: 'x'.repeat(2001) },
      expectedStatus: 400,
      expectedError: 'validation_error'
    }
  ];

  for (const test of tests) {
    try {
      // Set env vars
      Object.assign(process.env, test.env);
      
      const req = {
        json: async () => test.body
      };
      
      const response = await POST(req);
      const status = response.status || 200;
      const data = await response.json();
      
      const pass = status === test.expectedStatus;
      console.log(`${pass ? '✓' : '✗'} ${test.name}`);
      if (!pass) {
        console.log(`  Expected: ${test.expectedStatus}, Got: ${status}`);
        console.log(`  Response:`, data);
      }
    } catch (err) {
      console.log(`✗ ${test.name}`);
      console.log(`  Error:`, err.message);
    }
    
    // Clear env
    for (const key of Object.keys(test.env)) {
      delete process.env[key];
    }
  }
}

testContactDelivery();
