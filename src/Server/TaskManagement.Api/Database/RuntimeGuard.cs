using Npgsql;
namespace TaskManagement.Api.Database;
public static class RuntimeGuard
{
    public static async Task Check(string connectionString,string expectedRole,CancellationToken ct)
    {
        if(expectedRole is not("rt_api" or "rt_identity" or "rt_scheduler" or "rt_audit"))throw new ArgumentException("Unknown service role.",nameof(expectedRole));
        await using var ds=NpgsqlDataSource.Create(connectionString);
        await using var cmd=ds.CreateCommand("""
        SELECT current_setting('server_version_num')::integer>=180000 AND pg_has_role(current_user,@expected,'USAGE')
         AND NOT EXISTS(SELECT 1 FROM pg_roles r WHERE (pg_has_role(current_user,r.oid,'USAGE') OR pg_has_role(current_user,r.oid,'SET'))
          AND (r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication
           OR r.rolname IN('rt_api','rt_identity','rt_scheduler','rt_audit','rt_backup') AND r.rolname<>@expected
           OR r.rolname IN('pg_database_owner','pg_read_all_data','pg_write_all_data','pg_read_server_files','pg_write_server_files','pg_execute_server_program','pg_signal_backend','pg_maintain','pg_monitor','pg_read_all_settings','pg_read_all_stats','pg_stat_scan_tables','pg_checkpoint','pg_use_reserved_connections','pg_create_subscription')
           OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('core','auth','jobs') AND c.relowner=r.oid)
           OR EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname IN('core','auth','jobs') AND (n.nspowner=r.oid OR has_schema_privilege(r.oid,n.oid,'CREATE')))
           OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN('core','auth','jobs') AND p.proowner=r.oid)))
         AND (@expected='rt_identity' OR NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname='auth' AND c.relname='session' AND has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE')))
        """);
        cmd.Parameters.AddWithValue("expected",expectedRole);
        if(await cmd.ExecuteScalarAsync(ct) is not true)throw new InvalidOperationException("Service database account has unexpected, inherited, SET ROLE, ownership or powerful-role privileges.");
        if(expectedRole=="rt_api")
        {
            await using var schema=ds.CreateCommand("SELECT EXISTS(SELECT 1 FROM core.schema_version WHERE version=22)");
            if(await schema.ExecuteScalarAsync(ct) is not true)throw new InvalidOperationException("Apply all migrations through 021 before starting the production API.");
        }
    }
}
