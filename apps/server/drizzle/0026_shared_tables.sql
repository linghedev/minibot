CREATE TABLE "shared_rows" (
	"id" serial PRIMARY KEY NOT NULL,
	"table_name" text NOT NULL,
	"cells" jsonb NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shared_tables" (
	"name" text PRIMARY KEY NOT NULL,
	"columns" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shared_rows" ADD CONSTRAINT "shared_rows_table_name_shared_tables_name_fk" FOREIGN KEY ("table_name") REFERENCES "public"."shared_tables"("name") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
INSERT INTO shared_tables (name, columns) VALUES
('需求池','[{"name":"需求","type":"text","options":[]},{"name":"阶段","type":"select","options":["待评估","进行中","已完成"]},{"name":"票数","type":"number","options":[]},{"name":"负责人","type":"member","options":[]}]'),
('内容排期','[{"name":"标题","type":"text","options":[]},{"name":"发布日期","type":"date","options":[]},{"name":"状态","type":"select","options":["选题","撰写中","待发布","已发布"]},{"name":"作者","type":"member","options":[]},{"name":"稿件","type":"link","options":[]}]');
--> statement-breakpoint
INSERT INTO shared_rows (table_name,cells,updated_by) VALUES
('需求池','{"需求":"支持批量邀请成员","阶段":"待评估","票数":"12"}','示例'),
('需求池','{"需求":"手机上查看周报","阶段":"进行中","票数":"8"}','示例'),
('需求池','{"需求":"搜索历史对话","阶段":"已完成","票数":"21"}','示例'),
('内容排期',jsonb_build_object('标题','开源贡献指南','发布日期',current_date+2,'状态','待发布'),'示例'),
('内容排期',jsonb_build_object('标题','团队访谈','发布日期',current_date+7,'状态','撰写中'),'示例');
