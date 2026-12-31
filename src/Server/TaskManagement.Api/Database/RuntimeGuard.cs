using Npgsql;
namespace TaskManagement.Api.Database;
public static class RuntimeGuard
{
    public static async Task Check(string connectionString,CancellationToken ct)
    {
        await using var ds=NpgsqlDataSource.Create(connectionString);
        await using var cmd=ds.CreateCommand("""
        SELECT current_setting('server_version_num')::integer>=180000
         AND NOT r.rolsuper AND NOT r.rolbypassrls AND NOT r.rolcreatedb AND NOT r.rolcreaterole
         AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname IN('core','auth','jobs') AND c.relowner=r.oid)
        FROM pg_roles r WHERE r.rolname=current_user
        """);
        if(await cmd.ExecuteScalarAsync(ct) is not true)throw new InvalidOperationException("Runtime database must be PostgreSQL18+, least-privilege and not schema/table owner.");
    }
}
