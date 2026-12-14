import { supabase, createSupabaseAuthClient } from '../config/supabase.js';
import { isAllowedEmailDomain, validateStrongPassword } from '../utils/validators.js';

export async function signup(req, res) {
  try {
    const { email, password, full_name, role } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    if (!isAllowedEmailDomain(email)) {
      return res.status(400).json({
        error: 'Only @gmail and @yahoo email accounts are permitted on Rimostage.'
      });
    }

    const pwdCheck = validateStrongPassword(password);
    if (!pwdCheck.valid) {
      return res.status(400).json({ error: pwdCheck.message });
    }

    if (!supabase) {
      return res.status(503).json({ error: 'Supabase admin is not configured on the server' });
    }

    const assignedRole = (role === 'host') ? 'host' : 'student';
    const userName = full_name || email.split('@')[0];

    const { data, error } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: userName,
        role: assignedRole
      }
    });

    if (error) {
      if (error.message && (error.message.includes('Unregistered API key') || error.message.includes('API key') || error.message.includes('JWT') || error.status === 401)) {
        console.warn('[Server Auth Notice] Supabase admin key rejected (' + error.message + '). Handing off to client SDK.');
        return res.status(200).json({ success: false, fallbackToClient: true });
      }

      const isAlreadyRegistered = error.message && /already|exists|registered/i.test(error.message);
      if (isAlreadyRegistered && assignedRole === 'host') {
        try {
          const tempClient = createSupabaseAuthClient({ persistSession: false });
          const { data: verifyData, error: verifyErr } = await tempClient.auth.signInWithPassword({ email, password });

          if (verifyErr || !verifyData?.user) {
            return res.status(400).json({
              error: 'An account with this email already exists. Enter your existing account password to upgrade to Instructor, or sign in.'
            });
          }

          const existingUser = verifyData.user;
          const updatedName = full_name || existingUser.user_metadata?.full_name || userName;
          await supabase.auth.admin.updateUserById(existingUser.id, {
            user_metadata: {
              ...(existingUser.user_metadata || {}),
              full_name: updatedName,
              role: 'host'
            }
          });

          await supabase.from('profiles').upsert({
            id: existingUser.id,
            email: existingUser.email,
            full_name: updatedName,
            role: 'host'
          });

          return res.json({
            success: true,
            upgraded: true,
            user: {
              id: existingUser.id,
              email: existingUser.email,
              role: 'host',
              full_name: updatedName
            }
          });
        } catch (upgradeErr) {
          return res.status(400).json({ error: upgradeErr.message || 'Could not upgrade account to instructor.' });
        }
      }

      return res.status(400).json({ error: error.message });
    }

    try {
      await supabase.from('profiles').upsert({
        id: data.user.id,
        email: data.user.email,
        full_name: userName,
        role: assignedRole
      });
    } catch (_) {}

    res.json({
      success: true,
      user: {
        id: data.user.id,
        email: data.user.email,
        role: assignedRole,
        full_name: userName
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Internal registration error' });
  }
}

export async function login(req, res) {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const clientSb = createSupabaseAuthClient({ persistSession: true });

    const { data, error } = await clientSb.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password
    });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    let role = data.user?.user_metadata?.role || 'student';
    if (supabase) {
      try {
        const { data: prof } = await supabase
          .from('profiles')
          .select('role, full_name')
          .eq('id', data.user.id)
          .maybeSingle();
        if (prof?.role) role = prof.role;
      } catch (_) {}
    }

    return res.json({
      success: true,
      session: data.session,
      user: data.user,
      role
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Internal login error' });
  }
}

export async function resetPassword(req, res) {
  try {
    const { email, newPassword } = req.body || {};
    if (!email || !newPassword) {
      return res.status(400).json({ error: 'Email and new password are required' });
    }

    if (!supabase) {
      return res.status(503).json({ error: 'Supabase admin is not configured on the server' });
    }

    const pwdCheck = validateStrongPassword(newPassword);
    if (!pwdCheck.valid) {
      return res.status(400).json({ error: pwdCheck.message });
    }

    const { data: usersData, error: listErr } = await supabase.auth.admin.listUsers();
    if (listErr) throw listErr;

    const user = usersData?.users?.find(u => u.email.toLowerCase() === email.trim().toLowerCase());
    if (!user) {
      return res.status(404).json({ error: 'No account found with this email address.' });
    }

    const { error: updateErr } = await supabase.auth.admin.updateUserById(user.id, {
      password: newPassword
    });

    if (updateErr) throw updateErr;

    return res.json({
      success: true,
      message: 'Password updated successfully! You can now sign in with your new password.'
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Error updating password' });
  }
}
