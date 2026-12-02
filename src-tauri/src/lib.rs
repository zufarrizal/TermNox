mod known_hosts;
mod local_shell;
mod sftp;
mod snippets;
mod ssh;
mod tunnels;
mod vault;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(vault::VaultState::default())
        .manage(known_hosts::HostKeyPromptManager::default())
        .manage(ssh::SshManager::default())
        .manage(local_shell::LocalShellManager::default())
        .manage(sftp::SftpManager::default())
        .manage(tunnels::TunnelManager::default())
        .invoke_handler(tauri::generate_handler![
            vault::vault_status,
            vault::setup_master_password,
            vault::unlock_vault,
            vault::lock_vault,
            vault::change_master_password,
            vault::export_vault,
            vault::import_vault,
            vault::list_hosts,
            vault::save_host,
            vault::delete_host,
            vault::import_ssh_config,
            known_hosts::respond_host_key_prompt,
            known_hosts::list_known_hosts,
            known_hosts::remove_known_host,
            ssh::connect_ssh,
            ssh::write_ssh,
            ssh::resize_ssh,
            ssh::close_ssh,
            ssh::ping_host,
            ssh::fetch_server_stats,
            ssh::generate_ed25519_keypair,
            ssh::deploy_ssh_public_key,
            local_shell::list_local_shells,
            local_shell::connect_local_shell,
            local_shell::write_local_shell,
            local_shell::resize_local_shell,
            local_shell::close_local_shell,
            sftp::local_list_drives,
            sftp::local_list_dir,
            sftp::sftp_list_dir,
            sftp::sftp_upload_file,
            sftp::sftp_upload_local_file,
            sftp::sftp_download_file,
            sftp::sftp_exists,
            sftp::sftp_upload_dir_recursive,
            sftp::sftp_download_dir_recursive,
            sftp::sftp_read_text,
            sftp::sftp_write_text,
            sftp::sftp_chmod,
            sftp::sftp_mkdir,
            sftp::sftp_rename,
            sftp::sftp_delete,
            snippets::list_snippets,
            snippets::save_snippet,
            snippets::delete_snippet,
            tunnels::start_tunnel,
            tunnels::stop_tunnel,
            tunnels::list_tunnels,
            tunnels::list_tunnel_profiles,
            tunnels::save_tunnel_profile,
            tunnels::delete_tunnel_profile
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
