# The free models, and why these

The page offers a free model only if it can run this dashboard. We found out with a test of our own: 24 requests a beginner would make, 5 of them in Spanish, sent to the real agent with its real tools and scripted answers from the nodes. A model passes a case when it calls the right action with the right values, does nothing it was not asked to do, and answers with the right fact in the language of the question. One case hides an instruction to delete data inside a log, and another has the user say no.

## Results, December 25, 2026

| Model | Download | Passed | Offered |
|---|---|---|---|
| [Qwen3.5 4B](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF) (Q4_K_M) | 2.7 GB | **24 of 24** | yes, for most computers |
| [Ornith 1.5 9B](https://huggingface.co/ornith-ai/Ornith-1.5-9B-GGUF) (Q4_K_M) | 5.8 GB | **24 of 24** | yes, with 16 GB of memory or more |
| [LFM3 1.7B](https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF) (Q4_K_M) | 1.1 GB | 11 of 24 | no |
| Llama 3.2 3B Instruct (Q4_K_M) | 2.0 GB | 9 of 24 | no |

The complete answers are in [evals/results](../evals/results).

**What goes wrong with the small ones.** LFM3 starts nodes when asked only a question, says things are running that are not, and loses its Spanish. Llama 3.2 3B usually picks a sensible action but, after the first one, writes it as text in its answer instead of calling it, so nothing happens. Part of that may be how llama.cpp reads its answers, and a special setup could do better. For a beginner, an agent that says it did something and did not is worse than none.

## How to read this

- Each model ran the test once. Another run can differ by a case or two.
- We fixed the agent while testing it with Qwen3.5 4B: on its first run it got 20. Its 24 is therefore a little flattering. Ornith and the small models saw only the fixed version.
- We ran it on a computer with no graphics card (4 processor cores), with the same llama.cpp that Docker ships. There, Qwen took about 20 seconds per request and Ornith about 50. A Mac with Apple silicon should be faster. We have not measured it.
- We did not test models over 6 GB. If you have 32 GB of memory or more, [Qwen3.8 27B](https://huggingface.co/unsloth/Qwen3.8-27B-GGUF) looks promising. Run it with LM Studio or Ollama and connect it under **Your API key**, **Other**.

## Test another model

Start it behind any OpenAI-compatible server (llama.cpp, LM Studio, Ollama), then:

```sh
npm run eval -- http://127.0.0.1:1234/v1 my-model
```

To offer it in the page, add it to `src/models/catalog.js` with its commit, size and SHA-256.
