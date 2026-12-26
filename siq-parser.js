/* Browser-side .siq (ZIP + content.xml) parser — works 100% client-side on GitHub Pages */
(function (global) {
  async function inflateRaw(uint8) {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(uint8);
    writer.close();
    const res = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(res);
  }

  async function unzipEntries(arrayBuffer) {
    const view = new DataView(arrayBuffer);
    const bytes = new Uint8Array(arrayBuffer);
    // Find End of Central Directory (EOCD) signature 0x06054b50
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Некорректный ZIP/.siq архив');

    const totalEntries = view.getUint16(eocd + 10, true);
    let offset = view.getUint32(eocd + 16, true);
    const entries = new Map();
    const dec = new TextDecoder('utf-8');

    for (let i = 0; i < totalEntries; i++) {
      if (view.getUint32(offset, true) !== 0x02014b50) break;
      const method = view.getUint16(offset + 10, true);
      const compSize = view.getUint32(offset + 20, true);
      const nameLen = view.getUint16(offset + 28, true);
      const extraLen = view.getUint16(offset + 30, true);
      const commentLen = view.getUint16(offset + 32, true);
      const localHeaderOffset = view.getUint32(offset + 42, true);
      const name = dec.decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
      offset += 46 + nameLen + extraLen + commentLen;

      if (name.endsWith('/')) continue;
      const lNameLen = view.getUint16(localHeaderOffset + 26, true);
      const lExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
      const compData = bytes.subarray(dataStart, dataStart + compSize);

      let raw;
      if (method === 0) raw = compData;
      else if (method === 8) raw = await inflateRaw(compData);
      else continue;

      entries.set(name, raw);
    }
    return entries;
  }

  function byLocalName(parent, localName) {
    const out = [];
    for (const el of parent.getElementsByTagName('*')) {
      if (el.localName === localName) out.push(el);
    }
    return out;
  }

  async function parseSiqArrayBuffer(arrayBuffer, fileName) {
    const entries = await unzipEntries(arrayBuffer);
    let xmlBytes = null;
    const mediaUrls = new Map();

    for (const [key, data] of entries.entries()) {
      const norm = key.replace(/\\/g, '/');
      if (norm.toLowerCase() === 'content.xml') {
        xmlBytes = data;
      } else if (/^(images|audio|video)\//i.test(norm)) {
        const blobUrl = URL.createObjectURL(new Blob([data]));
        let decoded = norm;
        try { decoded = decodeURIComponent(norm); } catch (e) {}
        mediaUrls.set(decoded.toLowerCase(), blobUrl);
        const bare = decoded.split('/').pop().toLowerCase();
        if (bare) mediaUrls.set(bare, blobUrl);
      }
    }

    if (!xmlBytes) throw new Error('В файле .siq не найден content.xml');
    const xmlText = new TextDecoder('utf-8').decode(xmlBytes);
    const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
    const root = doc.documentElement;

    const packageName = (root.getAttribute('name') || (fileName || 'Пакет').replace(/\.siq$/i, '')).trim();
    const authors = byLocalName(root, 'author').map(e => (e.textContent || '').trim()).filter(Boolean);
    const packageAuthor = authors.join(', ');

    const rounds = [];
    for (const rEl of byLocalName(root, 'round')) {
      const round = { name: (rEl.getAttribute('name') || 'Раунд').trim(), themes: [] };
      for (const tEl of byLocalName(rEl, 'theme')) {
        const theme = { name: (tEl.getAttribute('name') || 'Тема').trim(), questions: [] };
        for (const qEl of byLocalName(tEl, 'question')) {
          const price = parseInt(qEl.getAttribute('price') || '100', 10) || 100;
          const textParts = [];
          let mediaType = '';
          let mediaUrl = '';

          const atoms = byLocalName(qEl, 'atom');
          for (const atom of atoms) {
            const atype = (atom.getAttribute('type') || 'text').toLowerCase();
            const val = (atom.textContent || '').trim();
            if (atype === 'marker') continue;
            if (atype === 'image' || atype === 'voice' || atype === 'audio' || atype === 'video') {
              const mName = (val.startsWith('@') ? val.slice(1) : val).toLowerCase();
              mediaType = atype === 'voice' ? 'audio' : atype;
              mediaUrl = mediaUrls.get(mName) || '';
            } else if (val) {
              textParts.push(val);
            }
          }

          if (atoms.length === 0) {
            for (const item of byLocalName(qEl, 'item')) {
              const itype = (item.getAttribute('type') || 'text').toLowerCase();
              const val = (item.textContent || '').trim();
              if (itype === 'image' || itype === 'audio' || itype === 'video') {
                mediaType = itype;
                mediaUrl = mediaUrls.get(val.toLowerCase()) || '';
              } else if (val) {
                textParts.push(val);
              }
            }
          }

          const rightAnswers = [];
          for (const rBlock of byLocalName(qEl, 'right')) {
            for (const aEl of byLocalName(rBlock, 'answer')) {
              const v = (aEl.textContent || '').trim();
              if (v) rightAnswers.push(v);
            }
          }

          const commentEl = byLocalName(qEl, 'comments')[0];
          theme.questions.push({
            price,
            text: textParts.join('\n'),
            answer: rightAnswers.length ? rightAnswers.join(' / ') : '(ответ не указан)',
            mediaType,
            mediaUrl,
            comment: commentEl ? (commentEl.textContent || '').trim() : ''
          });
        }
        if (theme.questions.length) round.themes.push(theme);
      }
      if (round.themes.length) rounds.push(round);
    }

    return { packageName, packageAuthor, rounds };
  }

  global.parseSiqArrayBuffer = parseSiqArrayBuffer;
})(window);
