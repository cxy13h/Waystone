import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const KWS_ARCHIVE_NAME = 'sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20';
const KWS_URL = `https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/${KWS_ARCHIVE_NAME}.tar.bz2`;

const ASR_ARCHIVE_NAME = 'sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05';
const ASR_URL = `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${ASR_ARCHIVE_NAME}.tar.bz2`;

const VAD_URL = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.int8.onnx';

const MODEL_ROOT = resolve('data/voice_models');
const FORCE = process.argv.includes('--force');

const REQUIRED_FILES = [
  'kws/encoder.int8.onnx',
  'kws/decoder.onnx',
  'kws/joiner.int8.onnx',
  'kws/tokens.txt',
  'kws/en.phone',
  'asr/encoder.int8.onnx',
  'asr/decoder.onnx',
  'asr/joiner.int8.onnx',
  'asr/tokens.txt',
  'asr/bpe.model',
  'asr/bpe.vocab',
  'silero_vad.int8.onnx',
];

function readVarint(buf, pos) {
  let result = 0n;
  let shift = 0n;
  while (pos < buf.length) {
    const byte = BigInt(buf[pos++]);
    result |= (byte & 0x7fn) << shift;
    if ((byte & 0x80n) === 0n) break;
    shift += 7n;
  }
  return [Number(result), pos];
}

/**
 * Exports a SentencePiece ModelProto (`bpe.model`) into sherpa-onnx `bpe.vocab`
 * (`piece<TAB>score` lines) without requiring Python or sentencepiece.
 */
function exportBpeVocab(bpeModelPath, bpeVocabPath) {
  const buf = readFileSync(bpeModelPath);
  const lines = [];
  let pos = 0;

  while (pos < buf.length) {
    const [tag, p1] = readVarint(buf, pos);
    pos = p1;
    const field = tag >> 3;
    const wire = tag & 7;

    if (wire === 2) {
      const [len, p2] = readVarint(buf, pos);
      pos = p2;
      const sub = buf.subarray(pos, pos + len);
      pos += len;

      if (field === 1) {
        let sp = 0;
        let piece = '';
        let score = 0;
        while (sp < sub.length) {
          const [st, sp1] = readVarint(sub, sp);
          sp = sp1;
          const sf = st >> 3;
          const sw = st & 7;

          if (sw === 2) {
            const [sl, sp2] = readVarint(sub, sp);
            sp = sp2;
            if (sf === 1) {
              piece = sub.subarray(sp, sp + sl).toString('utf8');
            }
            sp += sl;
          } else if (sw === 5) {
            if (sf === 2) {
              score = sub.readFloatLE(sp);
            }
            sp += 4;
          } else if (sw === 0) {
            const [, sp2] = readVarint(sub, sp);
            sp = sp2;
          } else if (sw === 1) {
            sp += 8;
          } else {
            break;
          }
        }
        if (piece) {
          lines.push(`${piece}\t${score}`);
        }
      }
    } else if (wire === 0) {
      const [, p2] = readVarint(buf, pos);
      pos = p2;
    } else if (wire === 5) {
      pos += 4;
    } else if (wire === 1) {
      pos += 8;
    } else {
      break;
    }
  }

  if (lines.length === 0) {
    throw new Error(`Failed to parse pieces from ${bpeModelPath}`);
  }
  writeFileSync(bpeVocabPath, `${lines.join('\n')}\n`, 'utf8');
  console.log(`[voice-models] Exported ${lines.length} pieces -> ${bpeVocabPath}`);
}

function downloadFile(url, dest) {
  console.log(`[voice-models] Downloading ${url}`);
  const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl';
  execFileSync(curlBin, ['-fL', '--retry', '3', '-o', dest, url], { stdio: 'inherit' });
}

function extractArchive(archivePath, outDir) {
  mkdirSync(outDir, { recursive: true });
  execFileSync('tar', ['-xf', archivePath, '-C', outDir], { stdio: 'inherit' });
}

function allModelsPresent() {
  return REQUIRED_FILES.every((rel) => {
    const full = join(MODEL_ROOT, rel);
    return existsSync(full) && statSync(full).size > 0;
  });
}

function main() {
  if (!FORCE && allModelsPresent()) {
    console.log(`[voice-models] All required files already present in ${MODEL_ROOT}`);
    return;
  }

  mkdirSync(join(MODEL_ROOT, 'kws'), { recursive: true });
  mkdirSync(join(MODEL_ROOT, 'asr'), { recursive: true });

  const workDir = join(tmpdir(), `waystone-voice-models-${Date.now()}`);
  mkdirSync(workDir, { recursive: true });

  try {
    const needKws =
      FORCE ||
      ['kws/encoder.int8.onnx', 'kws/decoder.onnx', 'kws/joiner.int8.onnx', 'kws/tokens.txt', 'kws/en.phone'].some(
        (rel) => !existsSync(join(MODEL_ROOT, rel))
      );
    if (needKws) {
      const kwsTar = join(workDir, 'kws.tar.bz2');
      downloadFile(KWS_URL, kwsTar);
      extractArchive(kwsTar, workDir);
      const src = join(workDir, KWS_ARCHIVE_NAME);
      copyFileSync(
        join(src, 'encoder-epoch-13-avg-2-chunk-16-left-64.int8.onnx'),
        join(MODEL_ROOT, 'kws/encoder.int8.onnx')
      );
      copyFileSync(
        join(src, 'decoder-epoch-13-avg-2-chunk-16-left-64.onnx'),
        join(MODEL_ROOT, 'kws/decoder.onnx')
      );
      copyFileSync(
        join(src, 'joiner-epoch-13-avg-2-chunk-16-left-64.int8.onnx'),
        join(MODEL_ROOT, 'kws/joiner.int8.onnx')
      );
      copyFileSync(join(src, 'tokens.txt'), join(MODEL_ROOT, 'kws/tokens.txt'));
      copyFileSync(join(src, 'en.phone'), join(MODEL_ROOT, 'kws/en.phone'));
    }

    const needAsr =
      FORCE ||
      ['asr/encoder.int8.onnx', 'asr/decoder.onnx', 'asr/joiner.int8.onnx', 'asr/tokens.txt', 'asr/bpe.model'].some(
        (rel) => !existsSync(join(MODEL_ROOT, rel))
      );
    if (needAsr) {
      const asrTar = join(workDir, 'asr.tar.bz2');
      downloadFile(ASR_URL, asrTar);
      extractArchive(asrTar, workDir);
      const src = join(workDir, ASR_ARCHIVE_NAME);
      copyFileSync(join(src, 'encoder.int8.onnx'), join(MODEL_ROOT, 'asr/encoder.int8.onnx'));
      copyFileSync(join(src, 'decoder.onnx'), join(MODEL_ROOT, 'asr/decoder.onnx'));
      copyFileSync(join(src, 'joiner.int8.onnx'), join(MODEL_ROOT, 'asr/joiner.int8.onnx'));
      copyFileSync(join(src, 'tokens.txt'), join(MODEL_ROOT, 'asr/tokens.txt'));
      copyFileSync(join(src, 'bpe.model'), join(MODEL_ROOT, 'asr/bpe.model'));
    }

    const bpeModelPath = join(MODEL_ROOT, 'asr/bpe.model');
    const bpeVocabPath = join(MODEL_ROOT, 'asr/bpe.vocab');
    if (FORCE || !existsSync(bpeVocabPath) || statSync(bpeVocabPath).size === 0) {
      exportBpeVocab(bpeModelPath, bpeVocabPath);
    }

    const vadPath = join(MODEL_ROOT, 'silero_vad.int8.onnx');
    if (FORCE || !existsSync(vadPath) || statSync(vadPath).size === 0) {
      downloadFile(VAD_URL, vadPath);
    }

    if (!allModelsPresent()) {
      throw new Error('Voice model setup completed with missing files.');
    }

    const totalMb =
      REQUIRED_FILES.reduce((sum, rel) => sum + statSync(join(MODEL_ROOT, rel)).size, 0) /
      (1024 * 1024);
    console.log(`[voice-models] Ready (${totalMb.toFixed(1)} MB) -> ${MODEL_ROOT}`);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

main();
