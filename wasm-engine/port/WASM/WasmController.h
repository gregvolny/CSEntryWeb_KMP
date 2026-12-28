#pragma once

// CSPro's zHtml/PortableLocalhost.cpp includes <WASM/WasmController.h> and asks this class for the server
// that turns files and generated content into URLs. CSPro's own header depends on Wasm Workers, which
// this build does not use, so this one takes its place: port/ comes first on zHtml's include path.

class PortableLocalFileServer;


class WasmController
{
public:
    static WasmController& GetInstance();

    PortableLocalFileServer& GetLocalFileServer();
};
