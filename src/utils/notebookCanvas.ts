export function generateSampleNotebookImage(mode: 'claro' | 'borroso'): {
  base64: string;
  mimeType: string;
  previewUrl: string;
} {
  const canvas = document.createElement('canvas');
  canvas.width = 760;
  canvas.height = 520;
  const ctx = canvas.getContext('2d');

  if (!ctx) {
    return { base64: '', mimeType: 'image/png', previewUrl: '' };
  }

  // Lined notebook paper background
  ctx.fillStyle = '#FCFBF7';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Horizontal ruled lines
  ctx.strokeStyle = '#DCE6F2';
  ctx.lineWidth = 1.5;
  for (let y = 72; y < canvas.height - 30; y += 44) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();
  }

  // Vertical red margin line
  ctx.strokeStyle = '#E8A5A5';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(86, 0);
  ctx.lineTo(86, canvas.height);
  ctx.stroke();

  // Subtle spiral binding holes
  ctx.fillStyle = '#E2E8F0';
  for (let y = 40; y < canvas.height; y += 64) {
    ctx.beginPath();
    ctx.arc(34, y, 10, 0, Math.PI * 2);
    ctx.fill();
  }

  // Handwritten style ink
  ctx.fillStyle = '#1E293B';
  ctx.font = 'italic 600 28px Georgia, serif';

  if (mode === 'claro') {
    ctx.fillText('Cuaderno de Ventas - Hoy', 110, 62);
    ctx.font = 'italic 26px Georgia, serif';
    ctx.fillText('Producto: Tortas caseras (8 unidades)', 110, 150);
    ctx.fillText('Ventas totales: S/ 160.00', 110, 238);
    ctx.fillText('Gastos (harina, huevos, cajas): S/ 64.00', 110, 326);
    ctx.fillText('Horas trabajo: 4 horas  |  Cuidado hijos: 5 h', 110, 414);
  } else {
    ctx.fillText('Apuntes del dia (rapido)', 110, 62);
    ctx.font = 'italic 26px Georgia, serif';
    ctx.fillText('Producto: Queques de naranja', 110, 150);
    ctx.fillText('Ventas: S/ 88  (o 80? tachado)', 110, 238);
    ctx.fillText('Gastos insumos: S/ 42', 110, 326);
    ctx.fillText('Tiempo trabajado: 3 horas aprox', 110, 414);

    // Add realistic pen smudge / cross-out over the "88" to test unclear-number confirmation
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.55)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(222, 230);
    ctx.bezierCurveTo(238, 218, 245, 246, 260, 224);
    ctx.stroke();

    ctx.fillStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.beginPath();
    ctx.ellipse(244, 232, 34, 16, -0.15, 0, Math.PI * 2);
    ctx.fill();
  }

  const dataUrl = canvas.toDataURL('image/png');
  return {
    base64: dataUrl,
    mimeType: 'image/png',
    previewUrl: dataUrl,
  };
}
