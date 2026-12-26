/** Runner 公布的 Pi 资源只包含菜单用的名称和说明。安装路径、包地址和配置留在机器上。 */
import { z } from "zod";

/** 技能命令只接受一个名称，路径、参数和正文不能作为名称传给 Pi。 */
export const skillNameSchema = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/);

/** 机器启动时解析的技能和扩展。内置技能与机器上另外安装的技能共用同一个命令空间。 */
export const piCatalogSchema = z.object({
  skills: z
    .array(
      z.object({
        name: skillNameSchema,
        description: z.string().max(1024),
        builtin: z.boolean(),
      }),
    )
    .max(2048),
  extensions: z.array(z.string().max(200)).max(512),
});

/** 在线机器上可用的 Pi 资源，见 `piCatalogSchema`。 */
export type PiCatalog = z.infer<typeof piCatalogSchema>;
