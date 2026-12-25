// The free models offered to run on this computer, all from Hugging Face. A model is here only if
// it passed this project's own test (npm run eval, results in docs/models.md). Files are pinned to
// one commit and checked against their SHA-256, because uploaders sometimes replace files.
export const MODELS = [
  {
    id: 'qwen3.5-4b', label: 'Qwen3.5 4B', maker: 'Alibaba, packed by Unsloth',
    repo: 'unsloth/Qwen3.5-4B-GGUF', commit: 'e87f176479d0855a907a41277aca2f8ee7a09523', file: 'Qwen3.5-4B-Q4_K_M.gguf', bytes: 2740937888,
    sha256: '00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4',
    license: 'Apache 2.0', licenseUrl: 'https://huggingface.co/Qwen/Qwen3.5-4B/blob/main/LICENSE', ramGB: 3.8, score: 24,
    about: 'The smallest one that does the job.', sampling: { temperature: 0.7, top_p: 0.8, top_k: 20 },
  },
  {
    id: 'ornith-1.5-9b', label: 'Ornith 1.5 9B', maker: 'Ornith AI',
    repo: 'ornith-ai/Ornith-1.5-9B-GGUF', commit: 'abdd624b12ebf020b767fff532ff44fe552b28c3', file: 'Ornith-1.5-9B-Q4_K_M.gguf', bytes: 5780090816,
    sha256: '70c112196e0b7023803c9762752e46d29e612a92c83f995bc3ba1ceb07e8fab6',
    license: 'MIT', licenseUrl: 'https://huggingface.co/ornith-ai/Ornith-1.5-9B-GGUF', ramGB: 7, score: 24,
    about: 'Bigger and trained to use tools. Slower to answer.', sampling: { temperature: 0.6, top_p: 0.95, top_k: 20 },
  },
];

// llama.cpp's server, the program that runs them: official builds, pinned and checked the same way.
const RELEASE = 'b13368';
const asset = (name, bytes, sha256) => ({ release: RELEASE, name: `llama-${RELEASE}-bin-${name}`, bytes, sha256, url: `https://github.com/ggml-org/llama.cpp/releases/download/${RELEASE}/llama-${RELEASE}-bin-${name}` });
export const ENGINES = {
  'darwin-arm64': asset('macos-arm64.tar.gz', 17629551, '615d610946ca893197d29d6fe4fced29db4a65aafc06c6883617902cdf8b066c'),
  'linux-x64': asset('ubuntu-x64.tar.gz', 24501903, '20bc773e5520fd593df1cd7f51d9845f4b7e565296fbda940db739727358ba83'),
  'linux-arm64': asset('ubuntu-arm64.tar.gz', 19904357, 'd8d87879ea308f4f3e6bfcd2ed2b913e39da20d1da890958607be6aa51494580'),
  'win32-x64': asset('win-cpu-x64.zip', 27446602, '6ddc1b22f4d41c191097cb1474e6ccc64d76f006c2b178cb04c61e64cddc103f'),
};
