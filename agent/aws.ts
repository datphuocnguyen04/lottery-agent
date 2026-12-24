// What both Lambda functions need: their settings, and the keys in Parameter Store.
import { GetParametersCommand, SSMClient } from "@aws-sdk/client-ssm";

const ssm = new SSMClient({});

export function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`missing setting ${name}`);
  return value;
}

export async function readKeys<Name extends string>(...names: Name[]): Promise<Record<Name, string>> {
  const path = (name: Name) => `${env("KEY_PREFIX")}/${name}`;
  const found = await ssm.send(new GetParametersCommand({ Names: names.map(path), WithDecryption: true }));
  const read = (name: Name) => {
    const value = found.Parameters?.find((p) => p.Name === path(name))?.Value?.trim();
    if (!value) throw new Error(`missing key ${path(name)}`);
    return value;
  };
  return Object.fromEntries(names.map((name) => [name, read(name)])) as Record<Name, string>;
}
