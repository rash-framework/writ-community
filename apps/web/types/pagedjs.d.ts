declare module "pagedjs" {
  export class Previewer {
    polisher: { destroy(): void };
    preview(content: Node, stylesheets: Record<string, string>[], renderTo: HTMLElement): Promise<{ total: number }>;
  }
}
