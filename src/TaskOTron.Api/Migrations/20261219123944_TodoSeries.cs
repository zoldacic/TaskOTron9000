using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TaskOTron.Api.Migrations
{
    /// <inheritdoc />
    public partial class TodoSeries : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "SeriesId",
                table: "Todos",
                type: "INTEGER",
                nullable: true);

            // Existing repeating tasks: each copy points at the task it came from
            // (RecurrenceParentId), so follow those chains from their first task and give every
            // task in a chain that first task's id.
            migrationBuilder.Sql("""
                WITH RECURSIVE chain(Id, Root) AS (
                    SELECT Id, Id FROM Todos
                    WHERE RecurrenceParentId IS NULL
                      AND (Recurrence <> 0 OR Id IN (SELECT RecurrenceParentId FROM Todos WHERE RecurrenceParentId IS NOT NULL))
                    UNION ALL
                    SELECT t.Id, c.Root FROM Todos t JOIN chain c ON t.RecurrenceParentId = c.Id
                )
                UPDATE Todos SET SeriesId = (SELECT Root FROM chain WHERE chain.Id = Todos.Id)
                WHERE Id IN (SELECT Id FROM chain);
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "SeriesId",
                table: "Todos");
        }
    }
}
