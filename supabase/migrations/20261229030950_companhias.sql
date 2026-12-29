-- Etapa 02, card #79: tabelas de companhia e colunas novas do ambiente (decisão D36).
--
-- Gerado pelo Drizzle Kit a partir de `src/banco/tabelas.ts`. `company_id` ainda aceita vazio: a migration
-- seguinte cria uma companhia para cada ambiente que já existe, e a última torna a coluna obrigatória.

CREATE TABLE "companies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nome" text NOT NULL,
	"status" text DEFAULT 'ativo' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_by" uuid,
	CONSTRAINT "companies_nome_check" CHECK (btrim(nome) <> '' and char_length(nome) <= 120),
	CONSTRAINT "companies_status_check" CHECK (status in ('ativo', 'inativo'))
);
--> statement-breakpoint
ALTER TABLE "companies" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "company_members" (
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text DEFAULT 'membro' NOT NULL,
	"status" text DEFAULT 'ativo' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_by" uuid,
	CONSTRAINT "company_members_pkey" PRIMARY KEY("company_id","user_id"),
	CONSTRAINT "company_members_role_check" CHECK (role in ('administrador', 'membro')),
	CONSTRAINT "company_members_status_check" CHECK (status in ('ativo', 'inativo'))
);
--> statement-breakpoint
ALTER TABLE "company_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "company_id" uuid;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "inativado_por" uuid;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "inativado_pelo_master" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_members" ADD CONSTRAINT "company_members_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_members" ADD CONSTRAINT "company_members_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_members" ADD CONSTRAINT "company_members_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_members" ADD CONSTRAINT "company_members_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_members" ADD CONSTRAINT "company_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "company_members_user_id_idx" ON "company_members" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_inativado_por_fkey" FOREIGN KEY ("inativado_por") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;
