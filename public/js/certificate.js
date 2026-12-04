/**
 * Verifiable Certificate Controller (E4)
 */
async function initCertificatePage() {
  const code = new URLSearchParams(window.location.search).get('code');
  const loading = document.getElementById('cert-loading');
  const errorBox = document.getElementById('cert-error');
  const frame = document.getElementById('cert-frame');

  document.getElementById('btn-print-cert')?.addEventListener('click', () => window.print());

  if (!code) {
    loading.style.display = 'none';
    errorBox.style.display = 'block';
    return;
  }

  try {
    const res = await fetch(`/api/certificates/verify/${encodeURIComponent(code)}`);
    const data = await res.json();
    if (!res.ok || !data.valid || !data.certificate) throw new Error('Invalid certificate');

    const c = data.certificate;
    loading.style.display = 'none';
    frame.style.display = 'block';

    document.getElementById('cert-recipient').textContent = c.recipient_name;
    document.getElementById('cert-course').textContent = c.course_title;
    document.getElementById('cert-host').textContent = c.host_name || 'Rimostage Instructor';
    document.getElementById('cert-date').textContent = `Issued on ${new Date(c.issued_at).toLocaleDateString()}`;
    document.getElementById('cert-code').textContent = c.certificate_code;

    const qrBox = document.getElementById('cert-qr');
    if (qrBox && window.QRCode) {
      new window.QRCode(qrBox, {
        text: window.location.href,
        width: 96,
        height: 96,
        colorDark: '#050d21',
        colorLight: '#ffffff'
      });
    }
  } catch {
    loading.style.display = 'none';
    errorBox.style.display = 'block';
  }
}

initCertificatePage();
