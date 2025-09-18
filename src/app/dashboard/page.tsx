'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

export default function Dashboard() {
  const [status, setStatus] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();

  useEffect(() => {
    checkAuth();
  }, []);

  const checkAuth = async () => {
    try {
      const response = await fetch('/api/auth/status');
      const data = await response.json();
      
      if (!data.session) {
        router.push('/');
        return;
      }
      
      setStatus(data);
    } catch (error) {
      console.error('Failed to check auth status:', error);
      router.push('/');
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center p-6 bg-gradient-to-br from-purple-900 via-blue-900 to-indigo-900">
        <div className="text-white">Loading...</div>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-6 bg-gradient-to-br from-purple-900 via-blue-900 to-indigo-900">
      <div className="w-full max-w-2xl">
        <div className="bg-white/10 backdrop-blur-md rounded-2xl shadow-xl p-8 border border-white/20">
          <h1 className="text-3xl font-bold text-white mb-2 text-center">
            Welcome to AfterParty!
          </h1>
          <p className="text-white/70 text-center mb-8">
            You're successfully authenticated
          </p>

          {status?.session && (
            <div className="space-y-4">
              <div className="bg-white/5 rounded-lg p-4">
                <h2 className="text-white font-semibold mb-2">Session Info</h2>
                <div className="space-y-2 text-white/70 text-sm">
                  <p>Phone: {status.session.phone}</p>
                  <p>Session ID: {status.session.sessionId}</p>
                  <p>Verified: {status.session.verified ? 'Yes' : 'No'}</p>
                  <p>Expires: {new Date(status.session.expiresAt).toLocaleString()}</p>
                </div>
              </div>

              {status?.services && (
                <div className="bg-white/5 rounded-lg p-4">
                  <h2 className="text-white font-semibold mb-2">System Status</h2>
                  <div className="space-y-2 text-white/70 text-sm">
                    <p>Storage: {status.services.storage.healthy ? '✅ Healthy' : '❌ Unhealthy'}</p>
                    <p>Twilio: {status.services.twilio.initialized ? '✅ Initialized' : '❌ Not Initialized'}</p>
                    <p>Circuit Breaker: {status.services.twilio.circuitBreaker}</p>
                    <p>Queue Size: {status.services.queue.queueSize}</p>
                    <p>Pending Messages: {status.services.queue.pending}</p>
                  </div>
                </div>
              )}

              <button
                onClick={() => {
                  document.cookie = 'afterparty_token=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;';
                  router.push('/');
                }}
                className="w-full py-3 bg-gradient-to-r from-red-600 to-pink-600 text-white font-semibold rounded-lg hover:from-red-700 hover:to-pink-700 transition transform hover:scale-[1.02] active:scale-[0.98]"
              >
                Logout
              </button>
            </div>
          )}
        </div>

        <p className="text-white/50 text-center text-xs mt-6">
          AfterParty - Keep the party going
        </p>
      </div>
    </main>
  );
}