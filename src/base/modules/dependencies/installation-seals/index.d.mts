interface InstallationKeys {
 INSTALLATION_KEY?: string;
 INSTALLATION_KEY_PREVIOUS?: string;
}
export function sealInstallationValue(config: InstallationKeys, domain: string, id: string, value: string): Promise<string>;
export function openInstallationValue(config: InstallationKeys, domain: string, id: string, envelope: string): Promise<string>;
