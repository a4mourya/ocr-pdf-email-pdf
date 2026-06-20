const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { google } = require('googleapis');
const { authenticate } = require('@google-cloud/local-auth');

const { SCOPES, PATHS } = require('../config');
const { log } = require('../utils/logger');
const { decodeBase64Url, walkParts, headerValue, parseFromEmail } = require('../utils/gmail');
const { sanitize, uniquePath } = require('../utils/file');

const SHOULD_EXTRACT = String(process.env.EXTRACT_JSON ?? 'true').toLowerCase() === 'true';
let extractInvoiceJsonFromPdf = null;

if (SHOULD_EXTRACT) {
  if (!process.env.OPENAI_API_KEY) {
    log('WARN', 'OPENAI_API_KEY not set. Skipping JSON extraction.');
  } else {
    try {
      // NOTE: we are already inside services/, so use './'
      ({ extractInvoiceJsonFromPdf } = require('./invoice-extract.service'));
    } catch (e) {
      log('WARN', `Extractor load failed: ${e.message}`);
    }
  }
}

log('BOOT', `EXTRACT_JSON=${String(process.env.EXTRACT_JSON ?? 'true')}, KEY=${!!process.env.OPENAI_API_KEY}, ExtractorLoaded=${!!extractInvoiceJsonFromPdf}`);

class GmailService {
  constructor() { this.gmail = null; }

  async loadSavedCredentialsIfExist() {
    try {
      const content = await fsp.readFile(PATHS.TOKEN, 'utf-8');
      const credentials = JSON.parse(content);
      return google.auth.fromJSON(credentials);
    } catch { return null; }
  }

  async saveCredentials(client) {
    const content = await fsp.readFile(PATHS.CREDENTIALS, 'utf-8');
    const keys = JSON.parse(content);
    const key = keys.installed || keys.web;
    const payload = JSON.stringify({
      type: 'authorized_user',
      client_id: key.client_id,
      client_secret: key.client_secret,
      refresh_token: client.credentials.refresh_token
    }, null, 2);
    await fsp.writeFile(PATHS.TOKEN, payload);
    log('AUTH', 'Saved token.json');
  }

  async authorize() {
    let client = await this.loadSavedCredentialsIfExist();
    if (!client) {
      if (!fs.existsSync(PATHS.CREDENTIALS)) {
        throw new Error('credentials.json not found. Put it in project root or set CREDENTIALS_PATH.');
      }
      log('AUTH', 'Launching browser for OAuth…');
      client = await authenticate({ scopes: SCOPES, keyfilePath: PATHS.CREDENTIALS });
      if (!client.credentials?.refresh_token) {
        throw new Error('No refresh_token. Keep app in Testing and add yourself as a Test user.');
      }
      await this.saveCredentials(client);
    } else {
      log('AUTH', 'Using existing token.json');
    }
    this.gmail = google.gmail({ version: 'v1', auth: client });
    return this.gmail;
  }

  async *listMessagesPaginated(query, maxCount) {
    let pageToken = undefined;
    let fetched = 0;
    while (true) {
      const res = await this.gmail.users.messages.list({
        userId: 'me',
        q: query,
        pageToken,
        maxResults: Math.min(100, Math.max(1, maxCount - fetched)),
      });
      const messages = res.data.messages || [];
      for (const msg of messages) {
        yield msg.id;
        fetched++;
        if (fetched >= maxCount) return;
      }
      pageToken = res.data.nextPageToken;
      if (!pageToken) break;
    }
  }

  async downloadPdfAttachments(messageId, outDir) {
    const msg = await this.gmail.users.messages.get({
      userId: 'me', id: messageId, format: 'full'
    });

    const payload = msg.data.payload;
    const headers = payload?.headers || [];
    const subject = headerValue(headers, 'Subject');
    const fromRaw = headerValue(headers, 'From');
    const { name: fromName, email: fromEmail } = parseFromEmail(fromRaw);
    const internalDateMs = Number(msg.data.internalDate || Date.now());
    const date = new Date(internalDateMs).toISOString().slice(0, 10);

    const saved = [];

    for (const part of walkParts(payload)) {
      const filename = part.filename || '';
      const isAttachment = part.body && part.body.attachmentId;
      const isPdfByName = filename.toLowerCase().endsWith('.pdf');
      const isPdfByMime = (part.mimeType || '').toLowerCase() === 'application/pdf';

      if (isAttachment && (isPdfByName || isPdfByMime)) {
        const att = await this.gmail.users.messages.attachments.get({
          userId: 'me', messageId, id: part.body.attachmentId
        });
        const data = att.data.data;
        if (!data) continue;

        const buffer = decodeBase64Url(data);
        const baseName = sanitize(
          [date, fromEmail || 'unknown@sender', subject || 'No Subject', filename || 'attachment.pdf'].join(' - ')
        ) || `attachment-${part.body.attachmentId}.pdf`;

        const dest = await uniquePath(outDir, baseName);
        await fsp.writeFile(dest, buffer);
        saved.push(dest);
        log('SAVED', path.resolve(dest));
      }
    }

    return { saved, meta: { fromEmail, fromName, subject, date } };
  }

  async markAsRead(messageId) {
    await this.gmail.users.messages.modify({
      userId: 'me', id: messageId,
      requestBody: { removeLabelIds: ['UNREAD'] },
    });
  }

  /**
   * @param {{query:string, outDir:string, max:number, markRead:boolean, jsonOutDir?:string}} opts
   */
  async processEmails({ query, outDir, max, markRead, jsonOutDir }) {
    await this.authorize();
    await fsp.mkdir(outDir, { recursive: true });

    // default: JSON next to each PDF unless JSON_OUT_DIR/jsonOutDir provided
    const forceJsonNextToPdf = !process.env.JSON_OUT_DIR && !jsonOutDir;
    const finalJsonOutDir = forceJsonNextToPdf ? null : (jsonOutDir || process.env.JSON_OUT_DIR);

    if (!forceJsonNextToPdf && SHOULD_EXTRACT && extractInvoiceJsonFromPdf) {
      await fsp.mkdir(finalJsonOutDir, { recursive: true });
      log('INFO', `JSON output dir: ${path.resolve(finalJsonOutDir)}`);
    }

    let totalSaved = 0, msgsScanned = 0, msgsMarkedRead = 0;
    const details = [];

    for await (const id of this.listMessagesPaginated(query, max)) {
      msgsScanned++;
      const { saved, meta } = await this.downloadPdfAttachments(id, outDir);

      if (saved.length > 0) {
        totalSaved += saved.length;

        const extracts = [];
        for (const pdfPath of saved) {
          const jsonPath = forceJsonNextToPdf
            ? path.join(path.dirname(pdfPath), path.basename(pdfPath).replace(/\.pdf$/i, '.json'))
            : path.join(finalJsonOutDir, path.basename(pdfPath).replace(/\.pdf$/i, '.json'));

          if (!SHOULD_EXTRACT) {
            await fsp.writeFile(jsonPath, JSON.stringify({ error: 'EXTRACT_JSON=false' }, null, 2));
            extracts.push({ file: path.resolve(pdfPath), json: path.resolve(jsonPath), debug: true });
            log('SKIP', `Extraction disabled; wrote stub JSON -> ${path.resolve(jsonPath)}`);
            continue;
          }
          if (!process.env.OPENAI_API_KEY) {
            await fsp.writeFile(jsonPath, JSON.stringify({ error: 'OPENAI_API_KEY missing' }, null, 2));
            extracts.push({ file: path.resolve(pdfPath), json: path.resolve(jsonPath), debug: true });
            log('WARN', `No OPENAI_API_KEY; wrote debug JSON -> ${path.resolve(jsonPath)}`);
            continue;
          }
          if (!extractInvoiceJsonFromPdf) {
            await fsp.writeFile(jsonPath, JSON.stringify({ error: 'Extractor not loaded (install zod-to-json-schema?)' }, null, 2));
            extracts.push({ file: path.resolve(pdfPath), json: path.resolve(jsonPath), debug: true });
            log('WARN', `Extractor missing; wrote debug JSON -> ${path.resolve(jsonPath)}`);
            continue;
          }

          try {
            const data = await extractInvoiceJsonFromPdf(pdfPath);
            await fsp.writeFile(jsonPath, JSON.stringify(data, null, 2));
            extracts.push({ file: path.resolve(pdfPath), json: path.resolve(jsonPath) });
            log('JSON', `Extracted -> ${path.resolve(jsonPath)}`);
          } catch (e) {
            const debug = {
              error: e.message,
              hint: 'If the .txt (same name as PDF) is empty, the PDF is scanned—add OCR.',
              pdf: path.resolve(pdfPath)
            };
            await fsp.writeFile(jsonPath, JSON.stringify(debug, null, 2));
            extracts.push({ file: path.resolve(pdfPath), json: path.resolve(jsonPath), debug: true });
            log('WARN', `Extraction failed; wrote debug JSON -> ${path.resolve(jsonPath)}`);
          }
        }

        if (markRead) {
          await this.markAsRead(id);
          msgsMarkedRead++;
          log('SEEN', `Marked read: ${id}`);
        }

        details.push({ id, saved: saved.map(p => path.resolve(p)), extracts, meta, markedRead: !!markRead });
      }
    }

    return {
      scanned: msgsScanned,
      savedCount: totalSaved,
      markedRead: msgsMarkedRead,
      outDir: path.resolve(outDir),
      jsonOutDir: forceJsonNextToPdf ? '(next-to-pdf)' : path.resolve(finalJsonOutDir),
      details
    };
  }
}

module.exports = GmailService;
