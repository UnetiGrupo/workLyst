import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
	appId: "com.worklyst.app",
	appName: "Worklyst",
	webDir: ".output/public",
	server: {
		// Solo desarrollo: el backend local responde por HTTP. Quitar antes de publicar.
		cleartext: true,
	},
	android: {
		// Solo desarrollo: el backend local responde por HTTP desde una WebView https.
		// Quitar antes de publicar.
		allowMixedContent: true,
	},
};

export default config;
