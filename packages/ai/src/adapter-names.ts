// The names of the adapters a worker can be set to call. Here, and not in
// an adapter's own file, so that reading a setting does not load a
// provider's library.

/** Amazon Bedrock (ADR 0010, amendment). */
export const BEDROCK = "bedrock";
