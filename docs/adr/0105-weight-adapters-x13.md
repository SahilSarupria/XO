# ADR 0105: Weight and LoRA components, with a loader for local models (X13)

Date: 2026-12-31. Status: accepted (engineering). Implements SPECIFICATION §1 (the `weights/lora/` component), §2.1 step 6 ("lora →
applied at inference layer if host supports weight loading; otherwise skipped"), §2.2 (L4), §2.3 (`weightsPatch()`) and the weight
artifact checks of §8.

## Context

The component type existed, and the capability layer skipped it everywhere with "L4 is not implemented". The done-when: a LoRA
component loads on a local model that supports it, and is skipped, and reported, elsewhere.

## Decisions

1. **One component, adapters per base model.** The `lora` component is one file, an _XO adapter container_: a magic, a JSON header
   (`xo-lora/1`) listing up to 8 adapters, then their files back to back. Each adapter names the base model it was trained on, as a
   local model server names it (`llama3.2:3b`), that model's architecture, its file format, its SHA-256, and optionally rank, alpha
   and what it was trained for. Weights trained on one base model are never applied to another, so a host gets an adapter only for
   the exact model it runs (`latest` is the default tag).
2. **Only files that hold numbers.** Safetensors and GGUF are accepted. A pickled or zipped PyTorch file (`.bin`, `.pt`) can run
   code when it is loaded, and is refused with that reason. Every adapter is checked when a package is validated (packed,
   published, installed) and when a draft takes it. The checks cover its header, every tensor's type, shape and byte range (no
   holes, no overlaps), and that its tensors are LoRA tensors (both halves of a pair). Every floating-point value must be finite. A
   GGUF must say it is a LoRA adapter for the stated architecture. A package that fails is refused (`WEIGHTS_INVALID`).
3. **The host decides, through the capability layer.** A host that loads weights into a model it runs has the `fine_tuning`
   capability and names its model. The layer then gives it the matching adapter (`weightsPatch()`), reaches L4, and binds the
   adapter's id, base model and digest into the signed load receipt. Every other host has the adapter skipped, with the reason in
   the receipt: it does not load weights, it runs another base model, it does not say which, or the container does not check out.
   Fine-tuned weight deltas (`finetune`) are carried but never applied.
4. **Ollama is the loader.** XO's local model provider makes the adapted model on the Ollama server once, named from the
   adapter's digest (`xo-<xo>-<12 hex>`). The base model must already be pulled there; XO never pulls one from the internet. Its
   architecture must match the adapter's. The adapter (and, for safetensors, an `adapter_config.json` with its rank and alpha) is
   pushed as blobs by digest, then the model is made with `/api/create` (`from` + `adapters`). After that the model is reused. Weight
   adapters go only to a model server on this server's own network.
5. **Used where XO asks a model with an XO.** Judgments and suite runs send the "with the XO" requests to the adapted model; a
   suite run's "alone" answers still come from the bare model, and the run records the adapter (or why it was not applied). If
   the adapter cannot be applied (base model not pulled, other architecture, server down), the package's `required` flag decides.
   A required adapter refuses that model. An optional one is left out, the call proceeds without it, and the record says so.
   `XO_LOCAL_WEIGHT_ADAPTERS=off` turns the whole path off.
6. **Authored in Studio.** An expert adds an adapter to an XO they write (Local models tab). The file is sent as it is, with the
   model it was trained on. The draft's package carries the adapter, so its package id changes and any signatures over the old
   content go.

## Consequences

- Fine-tuned expertise travels with an XO and reaches the one host that can use it, without changing any other host's behaviour.
- Recorded in KNOWN_LIMITATIONS [X13]: a backdoor trained into the weights cannot be seen by these checks (the benchmark suite run
  with and without the adapter is the behavioural check); only Ollama loads adapters; uploads are at most 64 MiB each; adapted
  models stay on the Ollama server until removed there.
