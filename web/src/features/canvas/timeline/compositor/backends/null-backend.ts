/**
 * 能力探测失败时的空后端：业务语义不变，只不产生可见输出。
 */
import type { CompositorBackend, RenderDescriptor } from "../types";

export class NullBackend implements CompositorBackend {
  readonly kind = "null" as const;

  resize(): void {}

  render(_descriptor: RenderDescriptor): void {
    void _descriptor;
  }

  dispose(): void {}
}
