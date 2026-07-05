import { parseFrontmatter } from "./frontmatter";

export interface CustomCommand {
  name: string;
  description: string;
  argumentHint?: string;
  /** Body template containing a literal `$ARGUMENTS` placeholder. */
  template: string;
  path: string;
}

const COMMAND_PATH_RE = /^\.dlway\/commands\/[^/]+\.md$/;

export function discoverCustomCommands(files: Record<string, string>): CustomCommand[] {
  const commands: CustomCommand[] = [];
  for (const [path, content] of Object.entries(files)) {
    if (!COMMAND_PATH_RE.test(path)) continue;
    const { attrs, body } = parseFrontmatter(content);
    const name = path.split("/").pop()!.replace(/\.md$/, "");
    commands.push({
      name,
      description: attrs.description || "",
      argumentHint: attrs["argument-hint"] || undefined,
      template: body,
      path,
    });
  }
  return commands;
}

export function renderCustomCommand(cmd: CustomCommand, args: string): string {
  if (cmd.template.includes("$ARGUMENTS")) {
    return cmd.template.split("$ARGUMENTS").join(args);
  }
  return args ? `${cmd.template}\n\n${args}` : cmd.template;
}
