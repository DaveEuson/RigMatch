// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.

/** A Basalt, Strata or llama.cpp server the match runs in, and where it answers. */
export type MatchEngine = { label: string; baseUrl: string };

export type NextSteps = {
  chatTitle: string;
  chatText: string;
  terminal: string;
  continueText: string;
  openWebUi: string;
  code: string;
  restAddress: string;
};

/**
 * The winner dialog's "how to use it" steps, for the program the match lives
 * in. Each program has its own commands and address: an Ollama command given
 * to an LM Studio match downloads a different model, and an LM Studio command
 * means nothing to someone running Strata.
 */
export function nextSteps({ model, shortName, inLmStudio, engine }: { model: string; shortName: string; inLmStudio: boolean; engine?: MatchEngine }): NextSteps {
  const continueText = (provider: string) => `Install the Continue extension${provider}, then select ${shortName} as your Autocomplete or Chat model. No API key needed.`;
  if (engine) {
    const url = engine.baseUrl.replace(/\/+$/, '');
    const address = url.replace(/^https?:\/\//, '');
    return {
      chatTitle: 'Chat here',
      chatText: `Opens the chat panel in RigMatch. ${shortName} is in ${engine.label}, which RigMatch Chat cannot reach yet.`,
      terminal: `curl ${url}/chat/completions -H "Content-Type: application/json" -d "{\\"model\\":\\"${model}\\",\\"messages\\":[{\\"role\\":\\"user\\",\\"content\\":\\"Hi\\"}]}"`,
      continueText: continueText(`, choose OpenAI-compatible as the provider with ${address} as its address`),
      openWebUi: `A full ChatGPT-style browser interface. Run it with Docker, then add an OpenAI connection to ${address} in its settings.`,
      code: `from openai import OpenAI\nclient = OpenAI(base_url="${url}", api_key="none")\nclient.chat.completions.create(model="${model}",\n  messages=[{"role":"user","content":"Hi"}])`,
      restAddress: address,
    };
  }
  if (inLmStudio) {
    return {
      chatTitle: 'Chat here',
      chatText: `Opens the chat panel in RigMatch. ${shortName} is in LM Studio, which RigMatch Chat cannot reach yet.`,
      terminal: `lms load ${model}`,
      continueText: continueText(', choose LM Studio as the provider'),
      openWebUi: 'A full ChatGPT-style browser interface. Run it with Docker, then add an OpenAI connection to localhost:1234/v1 in its settings.',
      code: 'import lmstudio as lms\nmodel = lms.llm("' + model + '")\nmodel.respond("Hi")',
      restAddress: 'localhost:1234/v1',
    };
  }
  return {
    chatTitle: 'RigMatch Chat',
    chatText: `Open RigMatch Chat — your AIM-style local AI messenger. ${shortName} is already online.`,
    terminal: `ollama run ${model}`,
    continueText: continueText(''),
    openWebUi: 'A full ChatGPT-style browser interface. Run it with Docker and it auto-connects to Ollama at localhost:11434.',
    code: 'import ollama\nollama.chat("' + model + '",\n  [{"role":"user","content":"Hi"}])',
    restAddress: 'localhost:11434/v1',
  };
}
