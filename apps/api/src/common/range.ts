import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { Request, Response } from 'express';

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.json': 'application/json; charset=utf-8',
  '.srt': 'application/x-subrip; charset=utf-8',
};

/** Streams a file with HTTP Range support (needed for video seeking). */
export async function sendFileWithRange(
  req: Request,
  res: Response,
  file: string,
  opts: { downloadName?: string; cacheSeconds?: number } = {},
) {
  let info;
  try {
    info = await stat(file);
  } catch {
    res.status(404).json({ statusCode: 404, message: 'File not found' });
    return;
  }
  const size = info.size;
  const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  res.setHeader('Content-Type', type);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', `private, max-age=${opts.cacheSeconds ?? 0}`);
  res.setHeader('Last-Modified', info.mtime.toUTCString());
  if (opts.downloadName) {
    res.setHeader('Content-Disposition', `attachment; filename="${opts.downloadName.replace(/[^A-Za-z0-9._-]/g, '_')}"`);
  }
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!m || (!m[1] && !m[2])) {
      res.status(416).setHeader('Content-Range', `bytes */${size}`).end();
      return;
    }
    let start: number;
    let end: number;
    if (!m[1]) {
      start = Math.max(0, size - Number(m[2]));
      end = size - 1;
    } else {
      start = Number(m[1]);
      end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    }
    if (start >= size || start > end) {
      res.status(416).setHeader('Content-Range', `bytes */${size}`).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    res.setHeader('Content-Length', String(end - start + 1));
    if (req.method === 'HEAD') return void res.end();
    createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
    return;
  }
  res.status(200);
  res.setHeader('Content-Length', String(size));
  if (req.method === 'HEAD') return void res.end();
  createReadStream(file).on('error', () => res.destroy()).pipe(res);
}
