#pragma once

#include <zHtml/PortableLocalFileServer.h>


// Serves the engine's virtual files and the files in its file system as URLs under
// <base URL>wlfs/. The page answers a request for such a URL by asking the engine for the content
// (see getVirtualFile in WasmBindings.cpp and public/sw.js).

class WasmLocalFileServer : public PortableLocalFileServer
{
public:
    struct File
    {
        std::shared_ptr<const std::vector<std::byte>> content;
        std::string content_type;
    };

    static WasmLocalFileServer& GetInstance();

    // sets the URL that the page serves the engine's files under; only before the first file is requested
    static void SetBaseUrl(std::string base_url);
    static const std::string& GetBaseUrl();

    // takes a URL made by this server, or only the part after wlfs/ (percent-encoded in both cases)
    std::optional<File> GetFile(std::string_view url_or_path_sv);

private:
    WasmLocalFileServer(const std::string& base_url);
};
