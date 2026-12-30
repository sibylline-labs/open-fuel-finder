/** Reads a gateway reply as one short line, so that a refusal for the wrong reason shows. */
import * as Schema from "effect/Schema";

const Reply = Schema.Struct({
  code: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(Schema.String),
  outcome: Schema.optionalKey(Schema.String),
  outcomes: Schema.optionalKey(
    Schema.Array(Schema.Struct({ outcome: Schema.String, code: Schema.optionalKey(Schema.String) })),
  ),
});
const decodeReply = Schema.decodeUnknownSync(Reply);
const ToolReply = Schema.Struct({
  result: Schema.Struct({
    isError: Schema.Boolean,
    content: Schema.Array(Schema.Struct({ text: Schema.String })),
  }),
});
const decodeToolReply = Schema.decodeUnknownSync(ToolReply);

export const describeOutcomes = (
  outcomes: readonly { readonly outcome: string; readonly code?: string | undefined }[],
): string => outcomes.map(({ outcome, code }) => (code === undefined ? outcome : `${outcome} ${code}`)).join(", ");

function describe(status: string, body: unknown): string {
  const { code, reason, outcome, outcomes } = decodeReply(body);
  return [status, reason ?? code ?? outcome ?? (outcomes && describeOutcomes(outcomes))].filter(Boolean).join(" ");
}

/** `403 not_covered`, `200 published`. */
export const describeReply = async (reply: Response): Promise<string> =>
  describe(String(reply.status), await reply.json());

/** `tool error not_covered`, `tool ok published`. */
export async function describeToolReply(reply: Response): Promise<string> {
  const { isError, content } = decodeToolReply(await reply.json()).result;
  const text = content[0]?.text ?? "";
  if (isError && !text.startsWith("{")) return "tool error invalid arguments";
  return describe(isError ? "tool error" : "tool ok", JSON.parse(text));
}
