"use client";

import { useState } from 'react';
import { toast } from 'sonner';
import { changePassword } from '@/lib/api/auth';

export function SettingsSection() {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6 md:p-8">
      <h3 className="text-xl font-bold text-gray-800 mb-6">Settings</h3>

      <div className="space-y-6">
        {/* Phase 3: password change via Better Auth. Other sessions are
            revoked; this session stays signed in. */}
        <form
          className="space-y-4 p-4 bg-gray-50 rounded-xl"
          onSubmit={async (e) => {
            e.preventDefault();
            if (newPassword.length < 8) {
              toast.error('New password must be at least 8 characters long.');
              return;
            }
            if (newPassword !== confirmPassword) {
              toast.error('New passwords do not match.');
              return;
            }
            setChangingPassword(true);
            try {
              await changePassword(currentPassword, newPassword);
              setCurrentPassword('');
              setNewPassword('');
              setConfirmPassword('');
              toast.success('Password changed. Other devices have been signed out.');
            } catch (err: any) {
              toast.error(err?.message || 'Could not change your password.');
            } finally {
              setChangingPassword(false);
            }
          }}
        >
          <div>
            <p className="font-semibold text-gray-800 text-sm">Change password</p>
            <p className="text-xs text-gray-500 mt-0.5">Changing your password signs out your other devices.</p>
          </div>
          <input type="password" value={currentPassword} required
            onChange={e => setCurrentPassword(e.target.value)}
            placeholder="Current password" autoComplete="current-password"
            className="w-full h-12 px-4 bg-white border border-gray-200 rounded-xl outline-none focus:border-brand-blue text-sm" />
          <input type="password" value={newPassword} required
            onChange={e => setNewPassword(e.target.value)}
            placeholder="New password" autoComplete="new-password"
            className="w-full h-12 px-4 bg-white border border-gray-200 rounded-xl outline-none focus:border-brand-blue text-sm" />
          <input type="password" value={confirmPassword} required
            onChange={e => setConfirmPassword(e.target.value)}
            placeholder="Confirm new password" autoComplete="new-password"
            className="w-full h-12 px-4 bg-white border border-gray-200 rounded-xl outline-none focus:border-brand-blue text-sm" />
          <button type="submit" disabled={changingPassword}
            className="h-11 px-6 bg-brand-blue hover:bg-brand-blue/90 text-white font-bold rounded-xl transition-all disabled:opacity-60 text-sm">
            {changingPassword ? 'Changing...' : 'Change password'}
          </button>
        </form>

      </div>
    </div>
  );
}
