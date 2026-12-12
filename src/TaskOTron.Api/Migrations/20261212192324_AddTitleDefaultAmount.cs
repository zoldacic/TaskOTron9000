using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TaskOTron.Api.Migrations
{
    /// <inheritdoc />
    public partial class AddTitleDefaultAmount : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Hand-written: EF's generated SQLite table rebuilds recreated TitleDefaultSub (with
            // its new two-column foreign key) before TitleDefaults had the matching key, which
            // SQLite rejects ("foreign key mismatch"). Same end schema, rebuilt child-last; the
            // join rows are parked first so dropping the parent can't cascade them away.
            migrationBuilder.Sql("""
                CREATE TABLE "ef_park_TitleDefaultSub" AS
                    SELECT "CategoriesId", "TitleDefaultsNormalizedTitle" FROM "TitleDefaultSub";
                DROP TABLE "TitleDefaultSub";

                CREATE TABLE "ef_temp_TitleDefaults" (
                    "NormalizedTitle" TEXT NOT NULL,
                    "AmountKey" TEXT NOT NULL DEFAULT '',
                    "MainId" TEXT NULL,
                    CONSTRAINT "PK_TitleDefaults" PRIMARY KEY ("NormalizedTitle", "AmountKey"),
                    CONSTRAINT "FK_TitleDefaults_Mains_MainId" FOREIGN KEY ("MainId") REFERENCES "Mains" ("Id") ON DELETE SET NULL
                );
                INSERT INTO "ef_temp_TitleDefaults" ("NormalizedTitle", "AmountKey", "MainId")
                    SELECT "NormalizedTitle", '', "MainId" FROM "TitleDefaults";
                DROP TABLE "TitleDefaults";
                ALTER TABLE "ef_temp_TitleDefaults" RENAME TO "TitleDefaults";
                CREATE INDEX "IX_TitleDefaults_MainId" ON "TitleDefaults" ("MainId");

                CREATE TABLE "TitleDefaultSub" (
                    "CategoriesId" TEXT NOT NULL,
                    "TitleDefaultsNormalizedTitle" TEXT NOT NULL,
                    "TitleDefaultsAmountKey" TEXT NOT NULL DEFAULT '',
                    CONSTRAINT "PK_TitleDefaultSub" PRIMARY KEY ("CategoriesId", "TitleDefaultsNormalizedTitle", "TitleDefaultsAmountKey"),
                    CONSTRAINT "FK_TitleDefaultSub_Subs_CategoriesId" FOREIGN KEY ("CategoriesId") REFERENCES "Subs" ("Id") ON DELETE CASCADE,
                    CONSTRAINT "FK_TitleDefaultSub_TitleDefaults_TitleDefaultsNormalizedTitle_TitleDefaultsAmountKey"
                        FOREIGN KEY ("TitleDefaultsNormalizedTitle", "TitleDefaultsAmountKey")
                        REFERENCES "TitleDefaults" ("NormalizedTitle", "AmountKey") ON DELETE CASCADE
                );
                CREATE INDEX "IX_TitleDefaultSub_TitleDefaultsNormalizedTitle_TitleDefaultsAmountKey"
                    ON "TitleDefaultSub" ("TitleDefaultsNormalizedTitle", "TitleDefaultsAmountKey");
                INSERT INTO "TitleDefaultSub" ("CategoriesId", "TitleDefaultsNormalizedTitle", "TitleDefaultsAmountKey")
                    SELECT "CategoriesId", "TitleDefaultsNormalizedTitle", '' FROM "ef_park_TitleDefaultSub";
                DROP TABLE "ef_park_TitleDefaultSub";
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_TitleDefaultSub_TitleDefaults_TitleDefaultsNormalizedTitle_TitleDefaultsAmountKey",
                table: "TitleDefaultSub");

            migrationBuilder.DropPrimaryKey(
                name: "PK_TitleDefaultSub",
                table: "TitleDefaultSub");

            migrationBuilder.DropIndex(
                name: "IX_TitleDefaultSub_TitleDefaultsNormalizedTitle_TitleDefaultsAmountKey",
                table: "TitleDefaultSub");

            migrationBuilder.DropPrimaryKey(
                name: "PK_TitleDefaults",
                table: "TitleDefaults");

            migrationBuilder.DropColumn(
                name: "TitleDefaultsAmountKey",
                table: "TitleDefaultSub");

            migrationBuilder.DropColumn(
                name: "AmountKey",
                table: "TitleDefaults");

            migrationBuilder.AddPrimaryKey(
                name: "PK_TitleDefaultSub",
                table: "TitleDefaultSub",
                columns: new[] { "CategoriesId", "TitleDefaultsNormalizedTitle" });

            migrationBuilder.AddPrimaryKey(
                name: "PK_TitleDefaults",
                table: "TitleDefaults",
                column: "NormalizedTitle");

            migrationBuilder.CreateIndex(
                name: "IX_TitleDefaultSub_TitleDefaultsNormalizedTitle",
                table: "TitleDefaultSub",
                column: "TitleDefaultsNormalizedTitle");

            migrationBuilder.AddForeignKey(
                name: "FK_TitleDefaultSub_TitleDefaults_TitleDefaultsNormalizedTitle",
                table: "TitleDefaultSub",
                column: "TitleDefaultsNormalizedTitle",
                principalTable: "TitleDefaults",
                principalColumn: "NormalizedTitle",
                onDelete: ReferentialAction.Cascade);
        }
    }
}
