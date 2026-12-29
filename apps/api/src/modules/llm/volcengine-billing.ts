import { createHash, createHmac } from "node:crypto";

/**
 * Minimal Volcengine Signature V4 helper for Billing QueryBalanceAcct.
 * Ark inference API keys cannot call this; IAM Access Key (AK/SK) is required.
 */
export async function queryVolcengineBalance(input: {
  accessKeyId: string;
  secretAccessKey: string;
}): Promise<{
  available_balance: string;
  cash_balance: string;
  arrears_balance: string;
  freeze_amount: string;
  account_id: number | null;
}> {
  const service = "billing";
  const region = "cn-north-1";
  const host = "billing.volcengineapi.com";
  const method = "GET";
  const path = "/";
  const query = "Action=QueryBalanceAcct&Version=2022-01-01";
  const now = new Date();
  const xDate = formatXDate(now);
  const shortDate = xDate.slice(0, 8);
  const payloadHash = sha256Hex("");
  const signedHeaders = "host;x-content-sha256;x-date";
  const canonicalHeaders =
    `host:${host}\n` + `x-content-sha256:${payloadHash}\n` + `x-date:${xDate}\n`;
  const canonicalRequest = [
    method,
    path,
    query,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");
  const credentialScope = `${shortDate}/${region}/${service}/request`;
  const stringToSign = [
    "HMAC-SHA256",
    xDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");
  const signingKey = getSigningKey(input.secretAccessKey, shortDate, region, service);
  const signature = createHmac("sha256", signingKey).update(stringToSign, "utf8").digest("hex");
  const authorization =
    `HMAC-SHA256 Credential=${input.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetch(`https://${host}/?${query}`, {
    method,
    headers: {
      Host: host,
      "X-Date": xDate,
      "X-Content-Sha256": payloadHash,
      Authorization: authorization,
    },
  });
  const text = await res.text();
  let json: {
    ResponseMetadata?: { Error?: { Code?: string; Message?: string } };
    Result?: {
      AvailableBalance?: string;
      CashBalance?: string;
      ArrearsBalance?: string;
      FreezeAmount?: string;
      AccountID?: number;
    };
  };
  try {
    json = JSON.parse(text) as typeof json;
  } catch {
    throw new Error(`火山费用接口返回无法解析（HTTP ${res.status}）`);
  }
  if (!res.ok || json.ResponseMetadata?.Error) {
    const err = json.ResponseMetadata?.Error;
    throw new Error(
      err?.Message ?? err?.Code ?? `火山费用查询失败（HTTP ${res.status}）`,
    );
  }
  const result = json.Result ?? {};
  return {
    available_balance: String(result.AvailableBalance ?? ""),
    cash_balance: String(result.CashBalance ?? ""),
    arrears_balance: String(result.ArrearsBalance ?? ""),
    freeze_amount: String(result.FreezeAmount ?? ""),
    account_id: typeof result.AccountID === "number" ? result.AccountID : null,
  };
}

function formatXDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function getSigningKey(
  secret: string,
  shortDate: string,
  region: string,
  service: string,
): Buffer {
  const kDate = createHmac("sha256", secret).update(shortDate, "utf8").digest();
  const kRegion = createHmac("sha256", kDate).update(region, "utf8").digest();
  const kService = createHmac("sha256", kRegion).update(service, "utf8").digest();
  return createHmac("sha256", kService).update("request", "utf8").digest();
}
