#include "StdAfx.h"
#include "Host.h"
#include "WasmActionInvoker.h"
#include "WasmApplicationInterface.h"
#include "WasmEngineInterface.h"
#include "WasmHtmlMapUI.h"
#include "WasmLocalFileServer.h"
#include <zToolsO/DirectoryLister.h>
#include <zToolsO/Encoders.h>
#include <zToolsO/NewlineSubstitutor.h>
#include <zToolsO/Screen.h>
#include <zUtilO/ConnectionString.h>
#include <zUtilO/Versioning.h>
#include <zHtml/PortableLocalhost.h>
#include <zHtml/UseHtmlDialogs.h>
#include <zAppO/Application.h>
#include <zAppO/Properties/ApplicationProperties.h>
#include <zMessageO/Messages.h>
#include <zDictO/CaptureInfo.h>
#include <zDictO/DDClass.h>
#include <zDictO/ValueSetResponse.h>
#include <zFormO/Box.h>
#include <zFormO/Field.h>
#include <zFormO/FieldColors.h>
#include <zFormO/Form.h>
#include <zFormO/FormFile.h>
#include <zFormO/Roster.h>
#include <zFormO/RosterColumn.h>
#include <zFormO/Text.h>
#include <zCapiO/CapiQuestionManager.h>
#include <zBridgeO/NPff.h>
#include <zCaseO/CaseSummary.h>
#include <zMapping/CoordinateConverter.h>
#include <zMapping/DefaultBaseMapEvaluator.h>
#include <zMapping/TPKReader.h>
#include <zEngineO/PffExecutor.h>
#include <zEntryO/CoreEntryPage.h>
#include <zEntryO/CoreEntryPageField.h>
#include <zEntryO/DeploymentPackageDownloader.h>
#include <zSyncO/BarcodeCredentials.h>
#include <zAction/ActionInvoker.h>
#ifdef CSWEB_ENGINE_HAS_GEOLOCATION_WATCH
#include <zAction/Geolocation.h>
#endif
#include <engine/Entdrv.h>

using emscripten::val;


// The functions that the page calls. docs/ENGINE_API.md describes them from the page's side.
//
// A function that can run application logic, wait for the user or use the network is asynchronous: the
// page gets a Promise. Every other function returns at once. Errors reach the page as a JavaScript
// Error (a rejected Promise for an asynchronous function). Objects are passed to the page as JSON text
// that is parsed once, which costs far less than building them one property at a time.

extern "C" void csweb_register_calls(const char* class_name, const char* kind, const char* names);


namespace
{
    // --------------------------------------------------------------------------
    // conversions
    // --------------------------------------------------------------------------

    std::string ToUtf8(const wstring_view text_sv)
    {
        return UTF8Convert::WideToUTF8(text_sv);
    }


    CString ToCString(const std::string_view text_sv)
    {
        return UTF8Convert::UTF8ToWide<CString>(text_sv);
    }


    val ParseJson(const std::string& json_text)
    {
        return val::global("JSON").call<val>("parse", json_text);
    }


    // creates an object for the page; the callback writes one JSON value
    template<typename Callback>
    val CreateValue(Callback&& callback)
    {
        const std::unique_ptr<JsonStringWriter> json_writer = Json::CreateStringWriter();
        callback(*json_writer);
        return ParseJson(json_writer->GetString());
    }


    std::optional<std::string> ToOptionalString(const val& value)
    {
        return value.isString() ? std::make_optional(value.as<std::string>()) :
                                  std::nullopt;
    }


    // --------------------------------------------------------------------------
    // the two kinds of call
    // --------------------------------------------------------------------------

    // An error is given to the page as the result of the function: an Error object that the host library
    // (port/js/host-library.js) throws once the call has returned. It is not thrown from here, because an
    // exception that leaves WebAssembly does not give back the part of the C stack that the call was
    // using, and every call into the engine shares that stack.
    val CreateError(const std::string& message)
    {
        val error = val::global("Error").new_(message.empty() ? std::string("The engine reported an error without a message.") : message);
        error.set("name", "CSProEngineError");
        return error;
    }


    template<typename Callback>
    val Guarded(Callback&& callback)
    {
        std::string error_message;

        try
        {
            if constexpr( std::is_void_v<decltype(callback())> )
            {
                callback();
                return val::undefined();
            }

            else
            {
                return val(callback());
            }
        }

        // the engine's exceptions (CSProException) are among these
        catch( const std::exception& exception )
        {
            error_message = exception.what();
        }

        return CreateError(error_message);
    }


    // for a function that returns at once
    template<typename Callback>
    val Immediate(Callback&& callback)
    {
        return Guarded(
            [&]()
            {
                const WebHost::ImmediateCall immediate_call;
                return callback();
            });
    }


    // for a function that the page waits for
    template<typename Callback>
    val Waitable(Callback&& callback)
    {
        return Guarded(
            [&]()
            {
                const WebHost::Task task;
                return callback();
            });
    }


    // --------------------------------------------------------------------------
    // the engine
    // --------------------------------------------------------------------------

    WasmEngineInterface& GetEngine()
    {
        return WasmEngineInterface::GetInstance();
    }


    WasmEngineInterface& GetEngineWithApplication()
    {
        WasmEngineInterface& engine = WasmEngineInterface::GetInstance();

        if( !engine.IsApplicationOpen() )
            throw CSProException("No application is open.");

        return engine;
    }


    // the engine with a case open for entry, or null when no field is being entered
    WasmEngineInterface* GetEngineEnteringCase()
    {
        WasmEngineInterface& engine = GetEngineWithApplication();

        return ( engine.GetCurrentEntryPage() != nullptr ) ? &engine :
                                                             nullptr;
    }


    const Application& GetApplication(WasmEngineInterface& engine)
    {
        const Application* const application = ( engine.GetPifFile() != nullptr ) ? engine.GetPifFile()->GetApplication() :
                                                                                    nullptr;
        if( application == nullptr )
            throw CSProException("No application is open.");

        return *application;
    }


    // the label of the level at which the cases of a level index start
    std::string LevelLabel(WasmEngineInterface& engine, const size_t level_index)
    {
        const std::vector<std::shared_ptr<CDEFormFile>>& form_files = GetApplication(engine).GetRuntimeFormFiles();
        const CDataDict* const dictionary = form_files.empty() ? nullptr : form_files.front()->GetDictionary();

#ifdef CSWEB_ENGINE_HAS_LEVEL_STREAMS
        const size_t number_levels_with_cases = ( dictionary != nullptr ) ? dictionary->GetStreamRootLevelIndexes().size() : 0;
#else
        // every case starts at the first level of the main dictionary
        const size_t number_levels_with_cases = ( dictionary != nullptr && dictionary->GetNumLevels() > 0 ) ? 1 : 0;
#endif

        if( level_index >= number_levels_with_cases )
            throw CSProException("The application has no level %d at which a case starts.", static_cast<int>(level_index));

#ifdef CSWEB_ENGINE_HAS_LEVEL_STREAMS
        return ToUtf8(engine.GetLevelLabel(level_index));
#else
        return ToUtf8(dictionary->GetLevel(0).GetLabel());
#endif
    }


    // --------------------------------------------------------------------------
    // the page that is being entered
    // --------------------------------------------------------------------------

    // Whether a field has responses to choose from. The engine makes the responses of a field for these
    // capture types only (CEntryDriver::GetResponseProcessor), and a field of another type has none to ask for.
    bool HasResponses(const CoreEntryPageField& page_field)
    {
        const CaptureType capture_type = page_field.GetEvaluatedCaptureInfo().GetCaptureType();

        return ( capture_type == CaptureType::RadioButton || capture_type == CaptureType::CheckBox ||
                 capture_type == CaptureType::DropDown    || capture_type == CaptureType::ComboBox ||
                 capture_type == CaptureType::ToggleButton );
    }


    void WriteResponses(JsonWriter& json_writer, const CoreEntryPageField& page_field)
    {
        if( !HasResponses(page_field) )
            return;

        const std::vector<std::shared_ptr<const ValueSetResponse>>& responses = page_field.GetResponses();

        if( responses.empty() )
            return;

        json_writer.BeginArray("responses");

        for( const std::shared_ptr<const ValueSetResponse>& response : responses )
        {
            if( response == nullptr )
                continue;

            const std::string& image_file_path = response->GetImageFilePath();

            json_writer.BeginObject()
                       .Write("code", response->GetCode())
                       .Write("label", response->GetLabel())
                       .Write("imageFilename", image_file_path)
                       .Write("isDiscrete", response->IsDiscrete())
                       .Write("textColor", response->GetTextColor().ToColorInt());

            // a URL that the page can load the image from
            if( !image_file_path.empty() )
                json_writer.Write("imageUrl", PortableLocalhost::CreateFileUrl(image_file_path));

            json_writer.EndObject();
        }

        json_writer.EndArray();
    }


    void WritePageField(JsonWriter& json_writer, const CoreEntryPageField& page_field)
    {
        const CaptureInfo& evaluated_capture_info = page_field.GetEvaluatedCaptureInfo();
        const CaptureType capture_type = evaluated_capture_info.GetCaptureType();
        const bool numeric = page_field.IsNumeric();

        json_writer.BeginObject()
                   .Write("name", ToUtf8(page_field.GetName()))
                   .Write("label", ToUtf8(page_field.GetLabel()))
                   .Write("isReadOnly", page_field.IsReadOnly())
                   .Write("symbol", page_field.GetSymbol())
                   .Write("fieldNumber", page_field.GetSymbol())
                   .Write("isMirror", page_field.IsMirror())
                   .Write("isNumeric", numeric);

        if( page_field.GetQuestionTextUrl() != nullptr )
            json_writer.Write("questionTextUrl", *page_field.GetQuestionTextUrl());

        if( page_field.GetHelpTextUrl() != nullptr )
            json_writer.Write("helpTextUrl", *page_field.GetHelpTextUrl());

        const SharableString note = page_field.GetNote();
        json_writer.Write("note", note.IsSet() ? *note : std::string());

        json_writer.Write("captureType", static_cast<int>(capture_type));

        if( numeric )
        {
            json_writer.Write("integerPartLength", page_field.GetIntegerPartLength())
                       .Write("fractionalPartLength", page_field.GetFractionalPartLength());

            const double numeric_value = page_field.GetNumericValue();

            if( numeric_value != NOTAPPL )
                json_writer.Write("numericValue", numeric_value);
        }

        else
        {
            json_writer.Write("alphaLength", page_field.GetAlphaLength())
                       .Write("isUpperCase", page_field.IsUpperCase())
                       .Write("isMultiline", page_field.IsMultiline())
                       .Write("alphaValue", ToUtf8(page_field.GetAlphaValue()));
        }

        // tick marks are drawn as the Windows CSEntry draws them: for every numeric field, and for an
        // alpha field unless it uses a Unicode text box or an Arabic font
        const CDEField* const form_field = page_field.GetField();

        if( form_field != nullptr )
        {
            const bool use_unicode_text_box = form_field->UseUnicodeTextBox();
            const bool arabic_font = form_field->GetFont().IsArabic();

            json_writer.Write("useUnicodeTextBox", use_unicode_text_box)
                       .Write("isArabic", arabic_font)
                       .Write("tickmarks", numeric || ( !use_unicode_text_box && !arabic_font ));
        }

        if( capture_type == CaptureType::Slider )
        {
            double min_value = 0;
            double max_value = 0;
            double step = 0;
            page_field.GetSliderProperties(min_value, max_value, step);

            json_writer.Write("sliderMinValue", min_value)
                       .Write("sliderMaxValue", max_value)
                       .Write("sliderStep", step);
        }

        else if( capture_type == CaptureType::CheckBox )
        {
            const int max_checkbox_selections = page_field.GetMaxCheckboxSelections();

            if( max_checkbox_selections > 0 )
                json_writer.Write("maxCheckboxSelections", max_checkbox_selections);
        }

        else if( capture_type == CaptureType::Date )
        {
            // the format in the form that date pickers use: yyyyMMdd
            CString date_format = evaluated_capture_info.GetExtended<DateCaptureInfo>().GetFormat();
            date_format.MakeLower();
            date_format.Replace(_T('m'), _T('M'));

            json_writer.Write("dateFormat", ToUtf8(date_format));
        }

        WriteResponses(json_writer, page_field);

        const std::vector<size_t>& selected_responses = page_field.GetSelectedResponses();

        if( !selected_responses.empty() )
        {
            json_writer.BeginArray("selectedResponses");

            for( const size_t selected_response : selected_responses )
                json_writer.Write(static_cast<int>(selected_response));

            json_writer.EndArray();
        }

        const C3DIndexes& indexes = page_field.GetIndexes();

        json_writer.Write("occurrenceNumber", indexes.getIndexValue(0))
                   .Write("occurrenceNumber2", indexes.getIndexValue(1))
                   .Write("occurrenceNumber3", indexes.getIndexValue(2));

        json_writer.BeginArray("indexes")
                   .Write(indexes.getIndexValue(0))
                   .Write(indexes.getIndexValue(1))
                   .Write(indexes.getIndexValue(2))
                   .EndArray();

        json_writer.EndObject();
    }


    // the position in the page's fields of the field that the engine is on
    size_t GetCurrentPageFieldIndex(const CoreEntryPage& page)
    {
        const std::vector<CoreEntryPageField>& page_fields = page.GetPageFields();

        for( size_t i = 0; i < page_fields.size(); ++i )
        {
            if( page_fields[i].GetField() == page.GetField() )
                return i;
        }

        return 0;
    }


    void WritePage(JsonWriter& json_writer, WasmEngineInterface& engine)
    {
        const CoreEntryPage* const page = engine.GetCurrentEntryPage();

        if( page == nullptr )
        {
            json_writer.WriteNull();
            return;
        }

        json_writer.BeginObject()
                   .Write("blockName", ToUtf8(page->GetBlockName()))
                   .Write("blockLabel", ToUtf8(page->GetBlockLabel()))
                   .Write("occurrenceLabel", page->GetOccurrenceLabel());

        if( page->GetBlockQuestionTextUrl() != nullptr )
            json_writer.Write("blockQuestionTextUrl", *page->GetBlockQuestionTextUrl());

        if( page->GetBlockHelpTextUrl() != nullptr )
            json_writer.Write("blockHelpTextUrl", *page->GetBlockHelpTextUrl());

        json_writer.BeginArray("fields");

        for( const CoreEntryPageField& page_field : page->GetPageFields() )
            WritePageField(json_writer, page_field);

        json_writer.EndArray();

        json_writer.Write("stopCode", engine.GetStopCode())
                   .Write("isSystemControlled", engine.IsSystemControlled())
                   .Write("currentFieldIndex", static_cast<int>(GetCurrentPageFieldIndex(*page)))
                   .EndObject();
    }


    val CreatePage(WasmEngineInterface& engine)
    {
        if( !engine.IsApplicationOpen() || engine.GetCurrentEntryPage() == nullptr )
            return val::null();

        return CreateValue([&](JsonWriter& json_writer) { WritePage(json_writer, engine); });
    }


    // runs a movement in the case that is being entered and returns the page that it led to
    template<typename Callback>
    val Move(Callback&& callback)
    {
        return Waitable(
            [&]()
            {
                WasmEngineInterface* const engine = GetEngineEnteringCase();

                if( engine == nullptr )
                    return val::null();

                callback(*engine);

                return CreatePage(*engine);
            });
    }


    // the place of a note in the list of notes; the engine refuses a place that its list does not have
    size_t ToNoteIndex(const int note_index)
    {
        return ( note_index < 0 ) ? SIZE_MAX : static_cast<size_t>(note_index);
    }


    CoreEntryPageField& GetPageField(WasmEngineInterface& engine, const std::string& field_name)
    {
        CoreEntryPage* const page = engine.GetCurrentEntryPage();

        if( page == nullptr )
            throw CSProException("No field is being entered.");

        CoreEntryPageField* const page_field = page->GetPageField(UTF8Convert::UTF8ToWide(field_name));

        if( page_field == nullptr )
            throw CSProException("The field '%s' is not on the page that is being entered.", field_name.c_str());

        return *page_field;
    }


    // A field of the page that takes a value. The engine's functions that set a value take it for granted
    // that the field is not a protected or a mirror field, so a page that names one is told so here.
    CoreEntryPageField& GetWritablePageField(WasmEngineInterface& engine, const std::string& field_name)
    {
        CoreEntryPageField& page_field = GetPageField(engine, field_name);

        if( page_field.IsReadOnly() )
            throw CSProException("The field '%s' is read-only.", field_name.c_str());

        return page_field;
    }


    // a field of the page that has a note; a mirror field shows the value of another field and has none
    CoreEntryPageField& GetPageFieldWithNote(WasmEngineInterface& engine, const std::string& field_name)
    {
        CoreEntryPageField& page_field = GetPageField(engine, field_name);

        if( page_field.IsMirror() )
            throw CSProException("The field '%s' is a mirror field, which has no note.", field_name.c_str());

        return page_field;
    }


    // the text of an alpha field as the engine keeps it: lines end with \n in a text box of several lines,
    // and any other field has spaces in the place of line ends
    CString ToAlphaFieldText(const CoreEntryPageField& page_field, const std::string& value)
    {
        std::wstring text = SO::ToNewlineLF(UTF8Convert::UTF8ToWide(value));

        if( page_field.GetEvaluatedCaptureInfo().GetCaptureType() != CaptureType::TextBox || !page_field.IsMultiline() )
            NewlineSubstitutor::MakeNewlineToSpace(text);

        return WS2CS(text);
    }


    // the place of a response among the responses of a field, as the page gives it
    size_t GetResponseIndex(const CoreEntryPageField& page_field, const std::string& field_name, const int index)
    {
        if( !HasResponses(page_field) || index < 0 || static_cast<size_t>(index) >= page_field.GetResponses().size() )
            throw CSProException("The field '%s' has no response %d.", field_name.c_str(), index);

        // a range of values is shown with the responses, but its value is typed, not chosen
        if( !page_field.GetResponses()[index]->IsDiscrete() )
            throw CSProException("The response %d of the field '%s' is a range of values, which cannot be chosen.", index, field_name.c_str());

        return static_cast<size_t>(index);
    }


    // the value as text, in the way that the page gives it for any kind of field: nothing is a blank field
    bool SetPageFieldValue(CoreEntryPageField& page_field, const std::string& value)
    {
        if( page_field.IsReadOnly() )
            return false;

        if( page_field.IsNumeric() )
        {
            const std::optional<double> numeric_value = CoreEntryEngineInterface::GetTypedNumber(UTF8Convert::UTF8ToWide(value));

            // text that is not a number, and a number that the field has no room for, is not stored
            if( !numeric_value.has_value() || !CoreEntryEngineInterface::NumberFitsField(page_field, *numeric_value) )
                return false;

            page_field.SetNumericValue(*numeric_value);
        }

        else
        {
            page_field.SetAlphaValue(ToAlphaFieldText(page_field, value));
        }

        return true;
    }


    // --------------------------------------------------------------------------
    // the case tree
    // --------------------------------------------------------------------------

    // the numbers that the Android version gives for the state of a node
    int GetCaseTreeColor(const CaseTreeNode::Color color)
    {
        return ( color == CaseTreeNode::Color::PARENT )       ? -1 :
               ( color == CaseTreeNode::Color::NEVERVISITED ) ?  0 :
               ( color == CaseTreeNode::Color::SKIPPED )      ?  1 :
               ( color == CaseTreeNode::Color::VISITED )      ?  2 :
               ( color == CaseTreeNode::Color::CURRENT )      ?  3 :
                                                                 4;
    }


    void WriteCaseTreeNode(JsonWriter& json_writer, const CaseTreeNode& node, const bool write_children)
    {
        json_writer.BeginObject()
                   .Write("id", node.getId())
                   .Write("name", ToUtf8(node.getName()))
                   .Write("label", ToUtf8(node.getLabel()))
                   .Write("value", ToUtf8(node.getValue()))
                   .Write("type", static_cast<int>(node.getType()))
                   .Write("color", GetCaseTreeColor(node.getColor()))
                   .Write("fieldSymbol", node.getFieldSymbol())
                   .Write("visible", node.getVisible());

        json_writer.BeginArray("index");

        for( const int index : node.getIndex() )
            json_writer.Write(index);

        json_writer.EndArray();

        json_writer.BeginArray("children");

        if( write_children )
        {
            for( const std::shared_ptr<CaseTreeNode>& child_node : node.getChildren() )
            {
                if( child_node != nullptr )
                    WriteCaseTreeNode(json_writer, *child_node, true);
            }
        }

        json_writer.EndArray();

        json_writer.EndObject();
    }


    // --------------------------------------------------------------------------
    // the forms of the application
    // --------------------------------------------------------------------------

    void WriteRectangle(JsonWriter& json_writer, const CRect& rectangle)
    {
        json_writer.Write("x", static_cast<int>(rectangle.left))
                   .Write("y", static_cast<int>(rectangle.top))
                   .Write("width", static_cast<int>(rectangle.Width()))
                   .Write("height", static_cast<int>(rectangle.Height()));
    }


    void WriteFormField(JsonWriter& json_writer, const CDEField& field)
    {
        json_writer.BeginObject()
                   .Write("name", ToUtf8(field.GetName()))
                   .Write("label", ToUtf8(field.GetLabel()));

        WriteRectangle(json_writer, field.GetDims());

        // the text that accompanies the field
        const CDEText& field_text = field.GetCDEText();
        const CRect& text_dims = field_text.GetDims();

        json_writer.Write("textX", static_cast<int>(text_dims.left))
                   .Write("textY", static_cast<int>(text_dims.top))
                   .Write("textWidth", static_cast<int>(text_dims.Width()))
                   .Write("textHeight", static_cast<int>(text_dims.Height()))
                   .Write("text", ToUtf8(field_text.GetText()));

        json_writer.Write("isProtected", field.IsProtected())
                   .Write("isSequential", field.IsSequential())
                   .Write("isMirror", field.IsMirror())
                   .Write("isPersistent", field.IsPersistent())
                   .Write("isHidden", field.IsHidden())
                   .Write("requireEnter", field.IsEnterKeyRequired())
                   .Write("isUpperCase", field.IsUpperCase());

        const CDictItem* const dict_item = field.GetDictItem();

        if( dict_item != nullptr )
        {
            json_writer.Write("itemName", dict_item->GetName())
                       .Write("length", static_cast<int>(dict_item->GetLen()))
                       .Write("decimals", static_cast<int>(dict_item->GetDecimal()))
                       .Write("isNumeric", IsNumeric(*dict_item))
                       .Write("zeroFill", dict_item->GetZeroFill())
                       .Write("decimalChar", dict_item->GetDecChar());

            // the capture type of the form, which is the dictionary's when the form does not set one
            const CaptureInfo& evaluated_capture_info = field.GetEvaluatedCaptureInfo();

            json_writer.Write("captureType", evaluated_capture_info.IsSpecified() ? static_cast<int>(evaluated_capture_info.GetCaptureType()) :
                                                                                    static_cast<int>(CaptureType::TextBox));

            // the values of the first value set, for the fields of a roster, which are drawn before they are entered
            const std::vector<DictValueSet>& dict_value_sets = dict_item->GetValueSets();

            if( !dict_value_sets.empty() && !dict_value_sets.front().GetValues().empty() )
            {
                json_writer.BeginArray("responses");

                for( const DictValue& dict_value : dict_value_sets.front().GetValues() )
                {
                    const std::vector<DictValuePair>& dict_value_pairs = dict_value.GetValuePairs();

                    if( dict_value_pairs.empty() )
                        continue;

                    json_writer.BeginObject()
                               .Write("code", dict_value_pairs.front().GetFrom())
                               .Write("label", ToUtf8(dict_value.GetLabel()))
                               .Write("imageFilename", dict_value.GetImageFilePath())
                               .Write("isDiscrete", dict_value_pairs.size() == 1 && dict_value_pairs.front().GetTo().empty())
                               .Write("textColor", dict_value.GetTextColor().ToColorInt())
                               .EndObject();
                }

                json_writer.EndArray();
            }
        }

        json_writer.EndObject();
    }


    void WriteFormRoster(JsonWriter& json_writer, const CDERoster& roster)
    {
        json_writer.BeginObject()
                   .Write("name", ToUtf8(roster.GetName()))
                   .Write("label", ToUtf8(roster.GetLabel()));

        WriteRectangle(json_writer, roster.GetDims());

        json_writer.Write("maxOccurrences", roster.GetMaxLoopOccs())
                   .Write("orientation", ( roster.GetOrientation() == RosterOrientation::Horizontal ) ? "Horizontal" : "Vertical")
                   .Write("freeMovement", roster.UsingFreeMovement())
                   .Write("freeMovementMode", static_cast<int>(roster.GetFreeMovement()))
                   .Write("fieldRowHeight", roster.GetFieldRowHeight())
                   .Write("headingRowHeight", roster.GetHeadingRowHeight())
                   .Write("stubColWidth", roster.GetStubColWidth())
                   .Write("colWidth", roster.GetColWidth());

        json_writer.BeginArray("columns");

        for( int i = 0; i < roster.GetNumCols(); ++i )
        {
            const CDECol* const column = roster.GetCol(i);

            if( column == nullptr )
                continue;

            json_writer.BeginObject()
                       .Write("width", column->GetWidth())
                       .Write("heading", ToUtf8(column->GetHeaderText().GetText()))
                       .Write("offsetX", static_cast<int>(column->GetOffset().x))
                       .Write("offsetY", static_cast<int>(column->GetOffset().y));

            json_writer.BeginArray("fields");

            for( int j = 0; j < column->GetNumFields(); ++j )
            {
                if( column->GetField(j) != nullptr )
                    WriteFormField(json_writer, *column->GetField(j));
            }

            json_writer.EndArray();

            json_writer.EndObject();
        }

        json_writer.EndArray();

        json_writer.BeginArray("fields");

        for( int i = 0; i < roster.GetNumItems(); ++i )
        {
            const CDEItemBase* const item = roster.GetItem(i);

            if( item != nullptr && item->GetItemType() == CDEFormBase::Field )
                WriteFormField(json_writer, *static_cast<const CDEField*>(item));
        }

        json_writer.EndArray();

        // the texts at the start of the rows
        json_writer.BeginArray("stubTexts");

        const CDETextSet& stub_text_set = roster.GetStubTextSet();

        for( size_t i = 0; i < stub_text_set.GetNumTexts(); ++i )
            json_writer.Write(ToUtf8(stub_text_set.GetText(i).GetText()));

        json_writer.EndArray();

        json_writer.EndObject();
    }


    void WriteFormText(JsonWriter& json_writer, const CDEText& text)
    {
        constexpr int BoldFontWeight = 700;
        const LOGFONT& logfont = text.GetFont().GetLOGFONT();

        std::wstring face_name;

        for( const auto ch : logfont.lfFaceName )
        {
            if( ch == 0 )
                break;

            face_name.push_back(static_cast<wchar_t>(ch));
        }

        json_writer.BeginObject()
                   .Write("text", ToUtf8(text.GetText()));

        WriteRectangle(json_writer, text.GetDims());

        json_writer.BeginObject("font")
                   .Write("height", static_cast<int>(logfont.lfHeight))
                   .Write("bold", logfont.lfWeight >= BoldFontWeight)
                   .Write("italic", logfont.lfItalic != 0)
                   .Write("underline", logfont.lfUnderline != 0)
                   .Write("faceName", ToUtf8(face_name))
                   .EndObject();

        json_writer.Write("color", static_cast<int>(text.GetColor().ToCOLORREF()))
                   .EndObject();
    }


    void WriteFormBox(JsonWriter& json_writer, const CDEBox& box)
    {
        const BoxType box_type = box.GetBoxType();

        json_writer.BeginObject();

        WriteRectangle(json_writer, box.GetDims());

        json_writer.Write("boxType", static_cast<int>(box_type))
                   .Write("boxTypeStr", ( box_type == BoxType::Raised ) ? "raised" :
                                        ( box_type == BoxType::Thin )   ? "thin" :
                                        ( box_type == BoxType::Thick )  ? "thick" :
                                                                          "etched")
                   .EndObject();
    }


    void WriteForm(JsonWriter& json_writer, const CDEForm& form)
    {
        json_writer.BeginObject()
                   .Write("name", ToUtf8(form.GetName()))
                   .Write("label", ToUtf8(form.GetLabel()))
                   .Write("width", static_cast<int>(form.GetDims().Width()))
                   .Write("height", static_cast<int>(form.GetDims().Height()))
                   .Write("backgroundColor", static_cast<int>(form.GetBackgroundColor().ToCOLORREF()))
                   .Write("questionTextHeight", static_cast<int>(form.GetQuestionTextHeight()));

        // the items of a form, by kind
        auto write_items = [&](const char* const key, const CDEFormBase::eItemType item_type, const auto& write_item)
        {
            json_writer.BeginArray(key);

            for( int i = 0; i < form.GetNumItems(); ++i )
            {
                const CDEItemBase* const item = form.GetItem(i);

                if( item != nullptr && item->GetItemType() == item_type )
                    write_item(*item);
            }

            json_writer.EndArray();
        };

        write_items("fields", CDEFormBase::Field, [&](const CDEItemBase& item) { WriteFormField(json_writer, static_cast<const CDEField&>(item)); });
        write_items("rosters", CDEFormBase::Roster, [&](const CDEItemBase& item) { WriteFormRoster(json_writer, static_cast<const CDERoster&>(item)); });
        write_items("texts", CDEFormBase::Text, [&](const CDEItemBase& item) { WriteFormText(json_writer, static_cast<const CDEText&>(item)); });

        json_writer.BeginArray("boxes");

        const CDEBoxSet& box_set = form.GetBoxSet();

        for( size_t i = 0; i < box_set.GetNumBoxes(); ++i )
            WriteFormBox(json_writer, box_set.GetBox(i));

        json_writer.EndArray();

        json_writer.EndObject();
    }


    void WriteFormData(JsonWriter& json_writer, WasmEngineInterface& engine)
    {
        const Application& application = GetApplication(engine);

        json_writer.BeginObject()
                   .Write("success", true)
                   .Write("applicationName", application.GetLabel())
                   .Write("useQuestionText", application.GetUseQuestionText())
                   .Write("centerForms", application.GetCenterForms());

        json_writer.BeginArray("formFiles");

        for( const std::shared_ptr<CDEFormFile>& form_file : application.GetRuntimeFormFiles() )
        {
            if( form_file == nullptr )
                continue;

            const FieldColors field_colors = form_file->GetEvaluatedFieldColors();

            json_writer.BeginObject()
                       .Write("name", ToUtf8(form_file->GetName()))
                       .Write("dictionaryName", form_file->GetDictionaryName())
                       .Write("pathOn", form_file->IsPathOn());

            json_writer.BeginObject("fieldColors")
                       .Write("unvisited", static_cast<int>(field_colors.GetColor(FieldStatus::Unvisited).ToCOLORREF()))
                       .Write("visited", static_cast<int>(field_colors.GetColor(FieldStatus::Visited).ToCOLORREF()))
                       .Write("current", static_cast<int>(field_colors.GetColor(FieldStatus::Current).ToCOLORREF()))
                       .Write("skipped", static_cast<int>(field_colors.GetColor(FieldStatus::Skipped).ToCOLORREF()))
                       .EndObject();

            json_writer.BeginArray("forms");

            for( int i = 0; i < form_file->GetNumForms(); ++i )
            {
                if( form_file->GetForm(i) != nullptr )
                    WriteForm(json_writer, *form_file->GetForm(i));
            }

            json_writer.EndArray();

            json_writer.EndObject();
        }

        json_writer.EndArray();

        json_writer.EndObject();
    }


    // --------------------------------------------------------------------------
    // the Action Invoker
    // --------------------------------------------------------------------------

    // The result of an action as the page of the application gets it: nothing is {}, text and JSON are
    // given as they are, and a number or a boolean as JSON. An error is given as { "error": ... }
    // and not as a rejected Promise, because the page shows the error of an action as its result.
    template<typename Callback>
    std::string RunActionForPage(Callback&& callback)
    {
        try
        {
            const ActionInvoker::Result result = callback();

            switch( result.GetType() )
            {
                case ActionInvoker::Result::Type::Undefined:
                    return "{}";

                case ActionInvoker::Result::Type::String:
                case ActionInvoker::Result::Type::JsonText:
                    return result.GetStringResult().GetString();

                default:
                    return result.GetResultAsJsonText<false>().GetString();
            }
        }

        catch( const CSProException& exception )
        {
            return WebHost::Arguments([&](JsonWriter& json_writer) { json_writer.Write("error", exception.what()); });
        }
    }


    // --------------------------------------------------------------------------
    // PFF files
    // --------------------------------------------------------------------------

    // makes a copy of a PFF with other properties, as a temporary file; with no properties the PFF itself is used
    std::string CreatePffWithProperties(const std::string& pff_file_path, const std::vector<std::tuple<std::string, std::string>>& pff_properties)
    {
        if( pff_properties.empty() )
            return pff_file_path;

        PFF pff(ToCString(pff_file_path));

        if( !pff.LoadPifFile(true) )
            throw CSProException("Error loading PFF: %s", pff_file_path.c_str());

        for( const auto& [command, argument] : pff_properties )
            pff.SetProperties(UTF8Convert::UTF8ToWide(command), { UTF8Convert::UTF8ToWide(argument) });

        // the description is set before the PFF is saved under another name, which would change a description
        // that comes from the name of the file
        pff.SetAppDescription(pff.GetEvaluatedAppDescription());

        const std::string temp_pff_file_path = GetUniqueTempFilePath(Path::GetFilename(pff_file_path), true);
        pff.SetPifFileName(ToCString(temp_pff_file_path));
        pff.Save(true);

        return temp_pff_file_path;
    }


    void WritePackages(JsonWriter& json_writer, const std::vector<ApplicationPackage>& packages)
    {
        json_writer.BeginArray("packages");

        for( const ApplicationPackage& package : packages )
        {
            // the times are given as the page's dates are, in milliseconds
            json_writer.BeginObject()
                       .Write("name", package.GetName())
                       .Write("description", package.GetDescription())
                       .Write("buildTime", static_cast<double>(package.GetBuildTime()) * 1000);

            if( package.GetInstalledVersionBuildTime() > 0 )
            {
                json_writer.Write("installedVersionBuildTime", static_cast<double>(package.GetInstalledVersionBuildTime()) * 1000);
            }

            else
            {
                json_writer.WriteNull("installedVersionBuildTime");
            }

            json_writer.Write("serverUrl", package.GetServerUrl())
                       .Write("deploymentType", static_cast<int>(package.GetDeploymentType()))
                       .EndObject();
        }

        json_writer.EndArray();
    }
}



// --------------------------------------------------------------------------
// CSProEngine
//
// The page creates objects of this class, but there is one engine: every
// object uses it.
// --------------------------------------------------------------------------

class CSProEngine
{
public:
    // The engine is set up when the page creates its first object, so that the folders that the engine
    // works in exist before the page puts an application in them.
    CSProEngine()
    {
        const WebHost::ImmediateCall immediate_call;

        try
        {
            GetEngine();
        }

        catch( const std::exception& )
        {
            // the function that the page calls next reports what is wrong
        }
    }

    // ----- the application

    val initApplication(const std::string& pff_path)
    {
        return Waitable([&]() { return GetEngine().OpenApplication(pff_path); });
    }

    val endApplication()
    {
        return Waitable([&]() { GetEngine().EndApplication(); });
    }

    val isApplicationOpen()
    {
        return Immediate([&]() { return GetEngine().IsApplicationOpen(); });
    }

    val getApplicationDescription()
    {
        return Immediate([&]() { return ToUtf8(GetEngineWithApplication().GetPifFile()->GetEvaluatedAppDescription()); });
    }

    val isSystemControlled()
    {
        return Immediate([&]() { return GetEngine().IsApplicationOpen() && GetEngine().IsSystemControlled(); });
    }

    val containsMultipleLanguages()
    {
        return Immediate([&]() { return GetEngineWithApplication().ContainsMultipleLanguages(); });
    }

    val changeLanguage()
    {
        return Waitable([&]() { GetEngineWithApplication().ChangeLanguage(); });
    }

    val getAskOpIDFlag()
    {
        return Immediate([&]() { return GetEngineWithApplication().GetAskOpIDFlag(); });
    }

    val getOpIDFromPff()
    {
        return Immediate([&]() { return ToUtf8(GetEngineWithApplication().GetPifFile()->GetOpID()); });
    }

    val setOperatorId(const std::string& operator_id)
    {
        return Immediate([&]() { GetEngineWithApplication().SetOperatorId(ToCString(operator_id)); });
    }

    val getAddLockFlag()         { return Immediate([&]() { return GetEngineWithApplication().GetPifFile()->GetAddLockFlag(); }); }
    val getModifyLockFlag()      { return Immediate([&]() { return GetEngineWithApplication().GetPifFile()->GetModifyLockFlag(); }); }
    val getDeleteLockFlag()      { return Immediate([&]() { return GetEngineWithApplication().GetPifFile()->GetDeleteLockFlag(); }); }
    val getViewLockFlag()        { return Immediate([&]() { return GetEngineWithApplication().GetPifFile()->GetViewLockFlag(); }); }
    val getCaseListingLockFlag() { return Immediate([&]() { return GetEngineWithApplication().GetPifFile()->GetCaseListingLockFlag(); }); }

    val doNotShowCaseListing()               { return Immediate([&]() { return GetEngineWithApplication().DoNotShowCaseListing(); }); }
    val getShowCaseTreeFlag()                { return Immediate([&]() { return GetEngineWithApplication().GetShowCaseTreeFlag(); }); }
    val getAutoAdvanceOnSelectionFlag()      { return Immediate([&]() { return GetEngineWithApplication().GetAutoAdvanceOnSelectionFlag(); }); }
    val getDisplayCodesAlongsideLabelsFlag() { return Immediate([&]() { return GetEngineWithApplication().GetDisplayCodesAlongsideLabelsFlag(); }); }
    val hasPersistentFields()                { return Immediate([&]() { return GetEngineWithApplication().HasPersistentFields(); }); }
    val allowsPartialSave()                  { return Immediate([&]() { return GetEngineWithApplication().AllowsPartialSave(); }); }
    val showsRefusalsAutomatically()         { return Immediate([&]() { return GetEngineWithApplication().GetShowRefusalsFlag(); }); }
    val hasSync()                            { return Immediate([&]() { return GetEngineWithApplication().HasSync(); }); }

    val getStartKeyString()
    {
        return Immediate([&]() { return ToUtf8(GetEngineWithApplication().GetPifFile()->GetStartKeyString()); });
    }

    val getStartPffKey()
    {
        return Immediate([&]() { return ToUtf8(GetEngineWithApplication().GetStartPffKey()); });
    }

    // what the PFF says to do when the application starts
    val queryPffStartMode()
    {
        return Waitable(
            [&]()
            {
                const CoreEntryEngineInterface::PffStartModeParameter parameter = GetEngineWithApplication().QueryPffStartMode();
                using Action = CoreEntryEngineInterface::PffStartModeParameter::Action;

                return CreateValue(
                    [&](JsonWriter& json_writer)
                    {
                        json_writer.BeginObject()
                                   .Write("action", ( parameter.action == Action::AddNewCase )  ? "add" :
                                                    ( parameter.action == Action::ModifyCase )  ? "modify" :
                                                    ( parameter.action == Action::ModifyError ) ? "modifyError" :
#ifdef CSWEB_ENGINE_HAS_LEVEL_STREAMS
                                                    ( parameter.action == Action::StartLevelError ) ? "startLevelError" :
#endif
                                                                                                  "none")
                                   .Write("modifyCasePosition", ( parameter.action == Action::ModifyCase ) ? parameter.modify_case_position : 0.0)
#ifdef CSWEB_ENGINE_HAS_LEVEL_STREAMS
                                   .Write("levelIndex", static_cast<int>(parameter.stream_index))
                                   .Write("errorMessage", UTF8Convert::WideToUTF8(parameter.error_message))
#else
                                   .Write("levelIndex", 0)
                                   .Write("errorMessage", "")
#endif
                                   .EndObject();
                    });
            });
    }

    val syncApp()
    {
        return Waitable([&]() { return GetEngineWithApplication().SyncApp(); });
    }


    // ----- cases

    // the levels at which a case can start; a dictionary without independent levels has only level 0
    val getStartableLevelIndexes()
    {
        return Immediate(
            [&]()
            {
                WasmEngineInterface& engine = GetEngineWithApplication();

                return CreateValue(
                    [&](JsonWriter& json_writer)
                    {
                        json_writer.BeginArray();
#ifdef CSWEB_ENGINE_HAS_LEVEL_STREAMS
                        for( const size_t stream_index : engine.GetStartableLevels() )
                            json_writer.Write(static_cast<int>(stream_index));
#else
                        json_writer.Write(0);
#endif
                        json_writer.EndArray();
                    });
            });
    }

    val getLevelLabel(const int level_index)
    {
        return Immediate(
            [&]() -> std::string
            {
                return LevelLabel(GetEngineWithApplication(), ( level_index < 0 ) ? SIZE_MAX : static_cast<size_t>(level_index));
            });
    }

    val getSequentialCaseIds()
    {
        return Immediate(
            [&]()
            {
                WasmEngineInterface& engine = GetEngineWithApplication();
                const AppMappingOptions& mapping_options = engine.GetMappingOptions();

                const std::vector<CoreEntryEngineInterface::CaseSummaryWithLatLong> case_summaries = mapping_options.IsDefined() ?
                    engine.GetSequentialCaseIds(true, ToCString(mapping_options.latitude_item), ToCString(mapping_options.longitude_item)) :
                    engine.GetSequentialCaseIds(true);

                std::map<size_t, std::string> level_labels;

                return CreateValue(
                    [&](JsonWriter& json_writer)
                    {
                        json_writer.BeginArray();

                        for( const CoreEntryEngineInterface::CaseSummaryWithLatLong& case_summary_with_lat_long : case_summaries )
                        {
                            const CaseSummary& case_summary = case_summary_with_lat_long.case_summary;
                            size_t level_index = 0;

#ifdef CSWEB_ENGINE_HAS_LEVEL_STREAMS
                            level_index = case_summary.GetStreamIndex();
#endif
                            if( level_labels.find(level_index) == level_labels.cend() )
                                level_labels.try_emplace(level_index, LevelLabel(engine, level_index));

                            // ids, label and position are the names that the first version of this function used
                            json_writer.BeginObject()
                                       .Write("ids", case_summary.GetKey())
                                       .Write("label", case_summary.GetCaseLabel())
                                       .Write("position", case_summary.GetPositionInRepository())
                                       .Write("key", case_summary.GetKey())
                                       .Write("caseLabel", case_summary.GetCaseLabelOrKey())
                                       .Write("caseNote", case_summary.GetCaseNote())
                                       .Write("isPartial", case_summary.IsPartial())
                                       .Write("latitude", case_summary_with_lat_long.latitude)
                                       .Write("longitude", case_summary_with_lat_long.longitude)
                                       .Write("levelIndex", static_cast<int>(level_index))
                                       .Write("levelLabel", level_labels[level_index])
                                       .EndObject();
                        }

                        json_writer.EndArray();
                    });
            });
    }

    val start()
    {
        return Waitable([&]() { return GetEngineWithApplication().Start(); });
    }

    val startAtLevel(const int level_index)
    {
        return Waitable(
            [&]()
            {
                WasmEngineInterface& engine = GetEngineWithApplication();

#ifdef CSWEB_ENGINE_HAS_LEVEL_STREAMS
                return ( level_index >= 0 ) && engine.Start(std::nullopt, static_cast<size_t>(level_index));
#else
                return ( level_index == 0 ) && engine.Start();
#endif
            });
    }

    val modifyCase(const double position_in_repository)
    {
        return Waitable([&]() { return GetEngineWithApplication().ModifyCase(position_in_repository); });
    }

    val insertCase(const double insert_before_position_in_repository, const int level_index)
    {
        return Waitable(
            [&]()
            {
                WasmEngineInterface& engine = GetEngineWithApplication();

#ifdef CSWEB_ENGINE_HAS_LEVEL_STREAMS
                return ( level_index >= 0 ) && engine.InsertCase(insert_before_position_in_repository, static_cast<size_t>(level_index));
#else
                return ( level_index == 0 ) && engine.InsertCase(insert_before_position_in_repository);
#endif
            });
    }

    val deleteCase(const double position_in_repository)
    {
        return Waitable([&]() { return GetEngineWithApplication().DeleteCase(position_in_repository); });
    }

    val viewCase(const double position_in_repository)
    {
        return Waitable([&]() { GetEngineWithApplication().GetRunAplEntry()->ViewCase(position_in_repository); });
    }

    val viewCurrentCase()
    {
        return Waitable(
            [&]()
            {
                WasmEngineInterface* const engine = GetEngineEnteringCase();

                if( engine != nullptr )
                    engine->GetRunAplEntry()->ViewCurrentCase();
            });
    }

    val onStop()
    {
        return Waitable(
            [&]()
            {
                if( GetEngine().IsApplicationOpen() )
                    GetEngine().OnStop();
            });
    }

    // the user asks to stop entering the case: the application's OnStop function runs, or the user is asked what to do
    val runUserTriggeredStop()
    {
        return Waitable(
            [&]()
            {
                WasmEngineInterface* const engine = GetEngineEnteringCase();

                if( engine != nullptr )
                    engine->RunUserTriggedStop();
            });
    }

    val getStopCode()
    {
        return Immediate([&]() { return GetEngine().IsApplicationOpen() ? GetEngine().GetStopCode() : -1; });
    }

    val partialSave()
    {
        return Waitable(
            [&]()
            {
                WasmEngineInterface* const engine = GetEngineEnteringCase();
                return ( engine != nullptr ) && engine->PartialSave();
            });
    }


    // ----- the page that is being entered

    val getCurrentPage()
    {
        return Immediate([&]() { return CreatePage(GetEngine()); });
    }

    val processPossibleRequests()
    {
        return Waitable(
            [&]()
            {
                WasmEngineInterface* const engine = GetEngineEnteringCase();

                if( engine != nullptr )
                    engine->ProcessPossibleRequests();
            });
    }

    val nextField()               { return Move([](WasmEngineInterface& engine) { engine.NextField(); }); }
    val previousField()           { return Move([](WasmEngineInterface& engine) { engine.PreviousField(); }); }
    val previousPersistentField() { return Move([](WasmEngineInterface& engine) { engine.PreviousPersistentField(); }); }
    val endGroup()                { return Move([](WasmEngineInterface& engine) { engine.EndGroup(); }); }
    val endLevel()                { return Move([](WasmEngineInterface& engine) { engine.EndLevel(); }); }
    val endLevelOcc()             { return Move([](WasmEngineInterface& engine) { engine.EndLevelOcc(); }); }
    val advanceToEnd()            { return Move([](WasmEngineInterface& engine) { engine.AdvanceToEnd(); }); }

    val goToField(const int field_symbol, const int index1, const int index2, const int index3)
    {
        return Move([&](WasmEngineInterface& engine) { engine.GoToField(field_symbol, index1, index2, index3); });
    }

    val goToNoteField(const int note_index)
    {
        return Move([&](WasmEngineInterface& engine) { engine.GoToNoteField(ToNoteIndex(note_index)); });
    }

    // stores the text of the current field as its value and moves on, as pressing Enter does in the Windows CSEntry
    val setFieldValueAndAdvance(const std::string& value)
    {
        return Move([&](WasmEngineInterface& engine) { engine.SetFieldValueAndAdvance(ToCString(value)); });
    }

    template<bool (CoreEntryEngineInterface::*OccurrenceFunction)()>
    val modifyOccurrence()
    {
        return Waitable(
            [&]()
            {
                WasmEngineInterface* const engine = GetEngineEnteringCase();
                return ( engine != nullptr ) && (engine->*OccurrenceFunction)();
            });
    }

    val insertOcc()      { return modifyOccurrence<&CoreEntryEngineInterface::InsertOcc>(); }
    val insertOccAfter() { return modifyOccurrence<&CoreEntryEngineInterface::InsertOccAfter>(); }
    val deleteOcc()      { return modifyOccurrence<&CoreEntryEngineInterface::DeleteOcc>(); }

    // sets the value of the current field without moving
    val setFieldValue(const std::string& value)
    {
        return Immediate(
            [&]()
            {
                WasmEngineInterface* const engine = GetEngineEnteringCase();

                if( engine == nullptr )
                    return false;

                CoreEntryPage& page = *engine->GetCurrentEntryPage();

                if( page.GetPageFields().empty() )
                    return false;

                const bool value_set = SetPageFieldValue(page.GetPageField(GetCurrentPageFieldIndex(page)), value);

                if( value_set )
                    engine->SetCaseModified();

                return value_set;
            });
    }

    val setFieldValueByName(const std::string& field_name, const std::string& value)
    {
        return Immediate(
            [&]()
            {
                WasmEngineInterface* const engine = GetEngineEnteringCase();

                if( engine == nullptr )
                    return false;

                CoreEntryPageField* const page_field = engine->GetCurrentEntryPage()->GetPageField(UTF8Convert::UTF8ToWide(field_name));

                if( page_field == nullptr || !SetPageFieldValue(*page_field, value) )
                    return false;

                engine->SetCaseModified();

                return true;
            });
    }

    // the setters that the Android version has for a field of the page
    val setFieldNumericValue(const std::string& field_name, const double value)
    {
        return Immediate(
            [&]()
            {
                WasmEngineInterface& engine = GetEngineWithApplication();
                CoreEntryPageField& page_field = GetWritablePageField(engine, field_name);

                if( !page_field.IsNumeric() )
                    throw CSProException("The field '%s' takes a text, not a number.", field_name.c_str());

                if( !std::isfinite(value) )
                    throw CSProException("The value that was given for the field '%s' is not a number.", field_name.c_str());

                if( !CoreEntryEngineInterface::NumberFitsField(page_field, value) )
                    throw CSProException("The field '%s' has no room for the number that was given.", field_name.c_str());

                page_field.SetNumericValue(value);
                engine.SetCaseModified();
            });
    }

    val setFieldAlphaValue(const std::string& field_name, const std::string& value)
    {
        return Immediate(
            [&]()
            {
                WasmEngineInterface& engine = GetEngineWithApplication();
                CoreEntryPageField& page_field = GetWritablePageField(engine, field_name);

                if( page_field.IsNumeric() )
                    throw CSProException("The field '%s' takes a number, not a text.", field_name.c_str());

                page_field.SetAlphaValue(ToAlphaFieldText(page_field, value));
                engine.SetCaseModified();
            });
    }

    val setFieldBlank(const std::string& field_name)
    {
        return Immediate(
            [&]()
            {
                WasmEngineInterface& engine = GetEngineWithApplication();
                CoreEntryPageField& page_field = GetWritablePageField(engine, field_name);

                if( page_field.IsNumeric() )
                {
                    page_field.SetNumericValue(NOTAPPL);
                }

                else
                {
                    page_field.SetAlphaValue(CString());
                }

                engine.SetCaseModified();
            });
    }

    val setFieldSelectedIndex(const std::string& field_name, const int index)
    {
        return Immediate(
            [&]()
            {
                WasmEngineInterface& engine = GetEngineWithApplication();
                CoreEntryPageField& page_field = GetWritablePageField(engine, field_name);

                page_field.SetSelectedResponses(GetResponseIndex(page_field, field_name, index));
                engine.SetCaseModified();
            });
    }

    val setFieldCheckedIndices(const std::string& field_name, const val indices)
    {
        return Immediate(
            [&]()
            {
                WasmEngineInterface& engine = GetEngineWithApplication();
                CoreEntryPageField& page_field = GetWritablePageField(engine, field_name);

                std::vector<size_t> selected_indices;

                if( !indices.isNull() && !indices.isUndefined() )
                {
                    if( !indices.isArray() )
                        throw CSProException("The responses of the field '%s' are given as a list of their places.", field_name.c_str());

                    for( const int index : emscripten::vecFromJSArray<int>(indices) )
                        selected_indices.emplace_back(GetResponseIndex(page_field, field_name, index));
                }

                // nothing chosen is a blank field, whatever the field is
                if( selected_indices.empty() )
                {
                    if( page_field.IsNumeric() )
                    {
                        page_field.SetNumericValue(NOTAPPL);
                    }

                    else
                    {
                        page_field.SetAlphaValue(CString());
                    }
                }

                else
                {
                    // only a field of check boxes takes several responses, and no more than its length holds
                    const size_t max_selections = ( page_field.GetEvaluatedCaptureInfo().GetCaptureType() == CaptureType::CheckBox ) ?
                        static_cast<size_t>(std::max(page_field.GetMaxCheckboxSelections(), 1)) : 1;

                    if( std::set<size_t>(selected_indices.cbegin(), selected_indices.cend()).size() > max_selections )
                    {
                        throw CSProException("The field '%s' takes no more than %d of its responses.", field_name.c_str(),
                                             static_cast<int>(max_selections));
                    }

                    page_field.SetSelectedResponses(selected_indices);
                }

                engine.SetCaseModified();
            });
    }

    val setFieldNote(const std::string& field_name, const std::string& note)
    {
        return Immediate(
            [&]()
            {
                WasmEngineInterface& engine = GetEngineWithApplication();
                GetPageFieldWithNote(engine, field_name).SetNote(note);
                engine.SetCaseModified();
            });
    }

    // shows the note of a field to the user, who can change it
    val editFieldNote(const std::string& field_name)
    {
        return Waitable([&]() { GetPageFieldWithNote(GetEngineWithApplication(), field_name).EditNote(); });
    }

    val showRefusals()
    {
        return Waitable(
            [&]()
            {
                WasmEngineInterface* const engine = GetEngineEnteringCase();
                return ( engine != nullptr ) && engine->ShowRefusedValues();
            });
    }

    val getQuestionText()
    {
        return Immediate(
            [&]()
            {
                WasmEngineInterface* const engine = GetEngineEnteringCase();

                if( engine == nullptr || engine->GetCurrentEntryPage()->GetPageFields().empty() )
                    return val::null();

                const CoreEntryPage& page = *engine->GetCurrentEntryPage();
                const CoreEntryPageField& page_field = page.GetPageFields()[GetCurrentPageFieldIndex(page)];

                // the question of the field, or of its block when the field has none
                const std::string* const question_text_url = ( page_field.GetQuestionTextUrl() != nullptr ) ? page_field.GetQuestionTextUrl() :
                                                                                                             page.GetBlockQuestionTextUrl();
                return CreateValue(
                    [&](JsonWriter& json_writer)
                    {
                        json_writer.BeginObject()
                                   .Write("fieldName", ToUtf8(page_field.GetName()));

                        if( question_text_url != nullptr )
                        {
                            json_writer.Write("questionTextUrl", *question_text_url);

                            const std::optional<WasmLocalFileServer::File> file = WasmLocalFileServer::GetInstance().GetFile(*question_text_url);

                            if( file.has_value() )
                            {
                                json_writer.Write("questionTextHtml", std::string_view(reinterpret_cast<const char*>(file->content->data()),
                                                                                       file->content->size()));
                            }
                        }

                        json_writer.EndObject();
                    });
            });
    }


    // ----- the application's forms, case tree and notes

    val getFormData()
    {
        return Immediate(
            [&]()
            {
                if( !GetEngine().IsApplicationOpen() )
                    return val::null();

                return CreateValue([&](JsonWriter& json_writer) { WriteFormData(json_writer, GetEngine()); });
            });
    }

    val getCapiDebugInfo()
    {
        return Immediate(
            [&]()
            {
                return CreateValue(
                    [&](JsonWriter& json_writer)
                    {
                        json_writer.BeginObject();

                        if( !GetEngine().IsApplicationOpen() )
                        {
                            json_writer.Write("error", "No application is open.");
                        }

                        else
                        {
                            WasmEngineInterface& engine = GetEngine();
                            const CapiQuestionManager* const question_manager = engine.GetRunAplEntry()->GetEntryDriver()->GetQuestMgr();

                            json_writer.Write("useQuestionText", GetApplication(engine).GetUseQuestionText())
                                       .Write("questMgrExists", question_manager != nullptr);

                            if( question_manager != nullptr )
                            {
                                const std::vector<CapiQuestion> questions = question_manager->GetQuestions();

                                json_writer.Write("numLanguages", static_cast<int>(question_manager->GetLanguages().size()));

                                if( !question_manager->GetLanguages().empty() )
                                    json_writer.Write("currentLanguage", question_manager->GetCurrentLanguage().GetName());

                                json_writer.Write("numQuestions", static_cast<int>(questions.size()));

                                json_writer.BeginArray("questionNames");

                                for( size_t i = 0; i < questions.size() && i < 10; ++i )
                                    json_writer.Write(questions[i].GetItemName());

                                json_writer.EndArray();
                            }
                        }

                        json_writer.EndObject();
                    });
            });
    }

    val getCaseTree()
    {
        return Immediate(
            [&]()
            {
                // the tree is the tree of the case that is being entered
                if( !GetEngine().IsApplicationOpen() || GetEngineEnteringCase() == nullptr )
                    return val::null();

                const std::shared_ptr<CaseTreeNode> case_tree = GetEngine().GetCaseTree();

                if( case_tree == nullptr )
                    return val::null();

                return CreateValue([&](JsonWriter& json_writer) { WriteCaseTreeNode(json_writer, *case_tree, true); });
            });
    }

    // the changes to the case tree since it was last asked for: 1 a node changed, 2 a node was added, 3 a node was removed
    val updateCaseTree()
    {
        return Immediate(
            [&]()
            {
                WasmEngineInterface* const engine = GetEngineEnteringCase();
                const std::vector<CaseTreeUpdate> updates = ( engine != nullptr ) ? engine->UpdateCaseTree() :
                                                                                    std::vector<CaseTreeUpdate>();

                return CreateValue(
                    [&](JsonWriter& json_writer)
                    {
                        json_writer.BeginArray();

                        for( const CaseTreeUpdate& update : updates )
                        {
                            const std::shared_ptr<CaseTreeNode>& node = update.getNode();

                            if( node == nullptr )
                                continue;

                            json_writer.BeginObject();

                            if( update.getType() == CaseTreeUpdate::UpdateType::NODE_MODIFIED )
                            {
                                json_writer.Write("type", 1)
                                           .Write("parentId", 0)
                                           .Write("childIndex", -1)
                                           .Key("node");

                                WriteCaseTreeNode(json_writer, *node, false);
                            }

                            else
                            {
                                const bool added = ( update.getType() == CaseTreeUpdate::UpdateType::NODE_ADDED );
                                const int child_index = update.getChildIndex();

                                json_writer.Write("type", added ? 2 : 3)
                                           .Write("parentId", node->getId())
                                           .Write("childIndex", child_index)
                                           .Key("node");

                                if( added && child_index >= 0 && static_cast<size_t>(child_index) < node->getChildren().size() &&
                                    node->getChildren()[child_index] != nullptr )
                                {
                                    WriteCaseTreeNode(json_writer, *node->getChildren()[child_index], true);
                                }

                                else
                                {
                                    json_writer.WriteNull();
                                }
                            }

                            json_writer.EndObject();
                        }

                        json_writer.EndArray();
                    });
            });
    }

    val getAllNotes()
    {
        return Immediate(
            [&]()
            {
                // the notes are those of the case that is being entered
                WasmEngineInterface* const engine = GetEngineEnteringCase();
                const std::vector<CoreEntryFieldNote> field_notes = ( engine != nullptr ) ? engine->GetAllNotes() :
                                                                                            std::vector<CoreEntryFieldNote>();

                return CreateValue(
                    [&](JsonWriter& json_writer)
                    {
                        json_writer.BeginArray();

                        for( const CoreEntryFieldNote& field_note : field_notes )
                        {
                            json_writer.BeginObject()
                                       .Write("index", static_cast<int>(field_note.index))
                                       .Write("note", ToUtf8(field_note.note))
                                       .Write("operatorId", ToUtf8(field_note.operator_id))
                                       .Write("isFieldNote", field_note.is_field_note)
                                       .Write("groupSymbolIndex", field_note.group_symbol_index)
                                       .Write("groupLabel", ToUtf8(field_note.group_label))
                                       .Write("label", ToUtf8(field_note.label))
                                       .EndObject();
                        }

                        json_writer.EndArray();
                    });
            });
    }

    val editCaseNote()
    {
        return Waitable(
            [&]()
            {
                WasmEngineInterface* const engine = GetEngineEnteringCase();

                if( engine != nullptr )
                    engine->EditCaseNote();
            });
    }

    val reviewNotes()
    {
        return Waitable(
            [&]()
            {
                WasmEngineInterface* const engine = GetEngineEnteringCase();

                if( engine != nullptr )
                    engine->ReviewNotes();
            });
    }

    val deleteNote(const int note_index)
    {
        return Waitable(
            [&]()
            {
                WasmEngineInterface* const engine = GetEngineEnteringCase();

                // without a case that is being entered there is no list of notes to name a note of
                if( engine == nullptr )
                    throw CSProException("The note is not in the list of the notes of the case.");

                engine->DeleteNote(ToNoteIndex(note_index));
            });
    }


    // ----- the userbar, maps and paradata

    val runUserbarFunction(const int userbar_index)
    {
        return Waitable(
            [&]()
            {
                WasmEngineInterface* const engine = GetEngineEnteringCase();

                if( engine != nullptr && userbar_index >= 0 )
                    engine->RunUserbarFunction(static_cast<size_t>(userbar_index));
            });
    }

    // the dictionary items that hold the position of a case, for a map of the cases
    val getMappingOptions()
    {
        return Immediate(
            [&]()
            {
                const AppMappingOptions& mapping_options = GetEngineWithApplication().GetMappingOptions();

                return CreateValue(
                    [&](JsonWriter& json_writer)
                    {
                        json_writer.BeginObject()
                                   .Write("latitudeItem", mapping_options.latitude_item)
                                   .Write("longitudeItem", mapping_options.longitude_item)
                                   .EndObject();
                    });
            });
    }

    val getBaseMapSelection()
    {
        return Immediate(
            [&]()
            {
                const BaseMapSelection base_map_selection = GetDefaultBaseMapSelection(*GetEngineWithApplication().GetPifFile());

                return CreateValue(
                    [&](JsonWriter& json_writer)
                    {
                        json_writer.BeginObject();
                        WasmApplicationInterface::WriteBaseMapSelection(json_writer, base_map_selection);
                        json_writer.EndObject();
                    });
            });
    }

    val formatCoordinates(const double latitude, const double longitude)
    {
        return Immediate(
            [&]()
            {
                const MappingProperties& mapping_properties = GetApplication(GetEngineWithApplication()).GetApplicationProperties().GetMappingProperties();
                return CoordinateConverter::ToString(mapping_properties.GetCoordinateDisplay(), latitude, longitude);
            });
    }

    // passes on the paradata events that the page collected while the engine was not running (positions, mostly)
    val getParadataCachedEvents()
    {
        return Immediate(
            [&]()
            {
                if( GetEngine().IsApplicationOpen() )
                    WasmApplicationInterface::GetInstance().ParadataDriverManager(Paradata::PortableMessage::QueryCachedEvents, nullptr);
            });
    }


    // ----- logic and the Action Invoker, for the page of the application

    val invokeLogicFunction(const std::string& function_name, const std::string& arguments_json)
    {
        return Waitable(
            [&]()
            {
                return RunActionForPage(
                    [&]()
                    {
                        const std::string action_arguments_json = WebHost::Arguments(
                            [&](JsonWriter& json_writer)
                            {
                                json_writer.Write("function", function_name);

                                if( !SO::IsWhitespace(arguments_json) && arguments_json != Json::Text::EmptyObject_sv )
                                {
                                    json_writer.Key("arguments");
                                    json_writer.Write(Json::Parse(arguments_json));
                                }
                            });

                        return WasmActionInvoker::RunAction("Logic.invoke", action_arguments_json);
                    });
            });
    }

    val evalLogic(const std::string& logic)
    {
        return Waitable(
            [&]()
            {
                return RunActionForPage(
                    [&]()
                    {
                        return WasmActionInvoker::RunAction("Logic.eval", WebHost::Arguments(
                            [&](JsonWriter& json_writer)
                            {
                                json_writer.Write("logic", logic);
                            }));
                    });
            });
    }

    // runs any action by its name, such as Path.getDirectoryListing
    val processAction(const std::string& action_name, const std::string& arguments_json)
    {
        return Waitable(
            [&]()
            {
                return RunActionForPage(
                    [&]()
                    {
                        // Logic_eval is accepted for Logic.eval, as it was by the first version of this function
                        std::string name = action_name;

                        if( name.find('.') == std::string::npos && name.find('_') != std::string::npos )
                            name[name.find('_')] = '.';

                        return WasmActionInvoker::RunAction(name, arguments_json);
                    });
            });
    }
};



// --------------------------------------------------------------------------
// DeploymentPackageDownloader
//
// Lists and installs the applications that a server offers. The results are
// the numbers of SyncClient::SyncResult: 1 done, 0 error, -1 canceled.
// --------------------------------------------------------------------------

class DeploymentPackageDownloaderBinding
{
public:
    val connectToServer(const std::string& server, const val application_name, const val credentials)
    {
        return Waitable(
            [&]()
            {
                SyncConnectionString sync_connection_string = server;

                // the credentials of a barcode are encrypted with the name of the application
                const std::optional<std::string> application_name_text = ToOptionalString(application_name);
                const std::optional<std::string> credentials_text = ToOptionalString(credentials);

                if( application_name_text.has_value() && credentials_text.has_value() )
                {
                    std::optional<std::tuple<std::string, std::string>> username_password = BarcodeCredentials::Decode(*application_name_text, *credentials_text);

                    if( username_password.has_value() )
                    {
                        sync_connection_string.SetUsernamePasswordProperties(std::move(std::get<0>(*username_password)),
                                                                             std::move(std::get<1>(*username_password)));
                    }
                }

                return static_cast<int>(GetDownloader().ConnectToServer(sync_connection_string));
            });
    }

    val listPackages()
    {
        return ListPackages(&DeploymentPackageDownloader::List);
    }

    val listUpdatablePackages()
    {
        return ListPackages(&DeploymentPackageDownloader::ListUpdatable);
    }

    val installPackage(const std::string& package_name, const bool force_full_install)
    {
        return Waitable([&]() { return static_cast<int>(GetDownloader().Install(package_name, force_full_install)); });
    }

    val updatePackage(const std::string& package_name, const std::string& server_url)
    {
        return Waitable([&]() { return static_cast<int>(GetDownloader().Update(package_name, server_url)); });
    }

    val disconnect()
    {
        return Waitable(
            [&]()
            {
                if( m_downloader != nullptr )
                    m_downloader->Disconnect();
            });
    }

private:
    // the engine has to exist before the downloader, which uses the services of the platform
    DeploymentPackageDownloader& GetDownloader()
    {
        if( m_downloader == nullptr )
        {
            WasmEngineInterface::GetInstance();
            m_downloader = std::make_unique<DeploymentPackageDownloader>(ApplicationPackageManager(PlatformInterface::GetInstance()->GetCSEntryDirectory()));
        }

        return *m_downloader;
    }

    val ListPackages(SyncClient::SyncResult (DeploymentPackageDownloader::*list_function)(std::vector<ApplicationPackage>&))
    {
        return Waitable(
            [&]()
            {
                std::vector<ApplicationPackage> packages;
                const SyncClient::SyncResult result = (GetDownloader().*list_function)(packages);

                return CreateValue(
                    [&](JsonWriter& json_writer)
                    {
                        json_writer.BeginObject()
                                   .Write("result", static_cast<int>(result));

                        WritePackages(json_writer, ( result == SyncClient::SyncResult::SYNC_OK ) ? packages : std::vector<ApplicationPackage>());

                        json_writer.EndObject();
                    });
            });
    }

private:
    std::unique_ptr<DeploymentPackageDownloader> m_downloader;
};



// --------------------------------------------------------------------------
// functions of the module
// --------------------------------------------------------------------------

namespace
{
    // ----- the environment

    val setEnvironment(const std::string& environment_json)
    {
        return Immediate([&]() { GetEngine().SetEnvironment(Json::Parse(environment_json)); });
    }

    val getInformationForAbout(const bool version_string)
    {
        return Immediate([&]() { return version_string ? Versioning::GetVersionDetailedString() : Versioning::GetReleaseDateString(); });
    }

    val getSystemSettingString(const std::string& setting_name, const std::string& default_value)
    {
        return Immediate(
            [&]()
            {
                GetEngine();
                return CoreEntryEngineInterface::GetSystemSetting(setting_name, default_value);
            });
    }

    val getSystemSettingBoolean(const std::string& setting_name, const bool default_value)
    {
        return Immediate(
            [&]()
            {
                GetEngine();
                return CoreEntryEngineInterface::GetSystemSetting(setting_name, default_value);
            });
    }

    // a text of the engine in the language that is in use, or the text given if the engine has none for the number
    val getRuntimeString(const int message_number, const std::string& text)
    {
        return Immediate(
            [&]()
            {
                GetEngine();
                const SharableString message_text = MGF::GetMessageText(message_number, text.c_str());
                return message_text.IsSet() ? *message_text : text;
            });
    }

    val useHtmlDialogs()
    {
        return Immediate([&]() { return UseHtmlDialogs(); });
    }

    // What this build of the engine has. The port can be built from more than one version of the engine's
    // source, and these features are not in all of them (CMakeLists.txt finds out which are there).
    val getEngineFeatures()
    {
        return Immediate(
            [&]()
            {
                return CreateValue(
                    [&](JsonWriter& json_writer)
                    {
                        json_writer.BeginObject()
#ifdef CSWEB_ENGINE_HAS_ENCRYPTED_SQLITE
                                   .Write("encryptedDataFiles", true)
#else
                                   .Write("encryptedDataFiles", false)
#endif
#ifdef CSWEB_ENGINE_HAS_LEVEL_STREAMS
                                   .Write("independentLevels", true)
#else
                                   .Write("independentLevels", false)
#endif
#ifdef CSWEB_ENGINE_HAS_GEOLOCATION_READER
                                   .Write("geolocation", true)
#else
                                   .Write("geolocation", false)
#endif
#ifdef CSWEB_ENGINE_HAS_GEOLOCATION_WATCH
                                   .Write("geolocationWatch", true)
#else
                                   .Write("geolocationWatch", false)
#endif
#ifdef CSWEB_ENGINE_HAS_SERIAL
                                   .Write("serialPorts", true)
#else
                                   .Write("serialPorts", false)
#endif
#ifdef CSWEB_ENGINE_HAS_SECURE_STORE
                                   .Write("secureStore", true)
#else
                                   .Write("secureStore", false)
#endif
#ifdef CSWEB_ENGINE_HAS_WIFI_P2P
                                   .Write("wifiDirect", true)
#else
                                   .Write("wifiDirect", false)
#endif
#ifdef CSWEB_ENGINE_HAS_MULTICAST_LOCK
                                   .Write("multicastLock", true)
#else
                                   .Write("multicastLock", false)
#endif
                                   .EndObject();
                    });
            });
    }

    val parseDimensionText(const std::string& dimension_text, const bool is_width)
    {
        return Immediate(
            [&]()
            {
                GetEngine();
                return static_cast<int>(Screen::ParseDimensionText(dimension_text, is_width ? Screen::GetMaxDisplayWidth() :
                                                                                              Screen::GetMaxDisplayHeight()));
            });
    }

    val createRegularExpressionFromFileSpec(const std::string& file_spec)
    {
        return Immediate([&]() { return ::CreateRegularExpressionFromFileSpec(file_spec); });
    }

    val getTpkMetadataAsJson(const std::string& tpk_file_path)
    {
        return Immediate(
            [&]()
            {
                const TPKReader tpk_reader(tpk_file_path);
                return tpk_reader.GetMetadataAsJson();
            });
    }


    // ----- the files that the engine serves to the pages that it shows

    // the content and the type of a file, given by a URL of the engine's file server (or by the part of it after wlfs/)
    val getVirtualFile(const std::string& url)
    {
        return Immediate(
            [&]()
            {
                GetEngine();
                const std::optional<WasmLocalFileServer::File> file = WasmLocalFileServer::GetInstance().GetFile(url);

                if( !file.has_value() )
                    return val::null();

                // the bytes are copied, because the view that is passed is of the engine's memory
                val result = val::object();
                result.set("content", val::global("Uint8Array").new_(emscripten::typed_memory_view(file->content->size(),
                                                                     reinterpret_cast<const uint8_t*>(file->content->data()))));
                result.set("contentType", file->content_type);

                return result;
            });
    }

    // the content of such a file as text; nothing if there is no such file
    val getVirtualFileContent(const std::string& url)
    {
        return Immediate(
            [&]()
            {
                GetEngine();
                const std::optional<WasmLocalFileServer::File> file = WasmLocalFileServer::GetInstance().GetFile(url);

                return file.has_value() ? std::string(reinterpret_cast<const char*>(file->content->data()), file->content->size()) :
                                          std::string();
            });
    }


    // ----- PFF files

    // what the page needs to know about a PFF to list it and to run it; null if the file cannot be read
    val getPffInfo(const std::string& pff_path)
    {
        return Immediate(
            [&]()
            {
                GetEngine();

                CNPifFile pff(ToCString(pff_path));

                if( !pff.LoadPifFile(true) )
                    return val::null();

                return CreateValue(
                    [&](JsonWriter& json_writer)
                    {
                        const bool entry_application = ( pff.GetAppType() == APPTYPE::ENTRY_TYPE );

                        json_writer.BeginObject()
                                   .Write("description", ToUtf8(pff.GetEvaluatedAppDescription()))
                                   .Write("isEntryApplication", entry_application)
                                   .Write("canRun", entry_application || PffExecutor::CanExecute(pff.GetAppType()))
                                   .Write("showInApplicationListing", static_cast<int>(pff.GetShowInApplicationListing()))
                                   .Write("appFilename", ToUtf8(pff.GetAppFName()))
                                   .Write("inputFilename", pff.GetSingleInputDataConnectionString().HasFilePath() ? pff.GetSingleInputDataConnectionString().GetFilePath() :
                                                                                                                    std::string())
                                   .Write("writeFilename", ToUtf8(PortableFunctions::PathToNativeSlash(pff.GetWriteFName(false))))
                                   .Write("onExitFilename", ToUtf8(pff.GetOnExitFilename()));

                        json_writer.BeginArray("externalFilenames");

                        for( const auto& [dictionary_name, connection_string] : pff.GetExternalDataConnectionStrings() )
                        {
                            if( connection_string.HasFilePath() )
                                json_writer.Write(connection_string.GetFilePath());
                        }

                        json_writer.EndArray();

                        json_writer.BeginArray("userFilenames");

                        for( const CString& user_filename : pff.GetUserFiles() )
                            json_writer.Write(ToUtf8(PortableFunctions::PathToNativeSlash(user_filename)));

                        json_writer.EndArray();

                        json_writer.EndObject();
                    });
            });
    }

    // returns the path of a PFF that has the properties given, as { "property": "value" }, in addition to its own
    val createPffWithProperties(const std::string& pff_path, const std::string& properties_json)
    {
        return Immediate(
            [&]()
            {
                GetEngine();

                std::vector<std::tuple<std::string, std::string>> pff_properties;

                if( !SO::IsWhitespace(properties_json) )
                {
                    const JsonNode properties_node = Json::Parse(properties_json);

                    if( !properties_node.IsObject() )
                        throw CSProException("The properties of a PFF have to be given as an object.");

                    properties_node.ForeachNode(
                        [&](const std::string_view key_sv, const JsonNode& value_node)
                        {
                            pff_properties.emplace_back(std::string(key_sv), value_node.IsString() ? value_node.Get<std::string>() :
                                                                                                     value_node.GetNodeAsString());
                        });
                }

                return CreatePffWithProperties(pff_path, pff_properties);
            });
    }

    // Finds the PFF that a link names and returns the path of a PFF with the properties of the link. The
    // link is the part that follows /pff/ in the links of the Android version: a path under the CSEntry
    // directory, or only a file name, followed by properties as a query (Menu.pff?Key=0101&Lock=Modify).
    val createPffFromDeepLink(const std::string& path_and_query)
    {
        return Immediate(
            [&]()
            {
                GetEngine();

                const size_t query_string_start_pos = path_and_query.find('?');
                const std::string_view path_sv = std::string_view(path_and_query).substr(0, query_string_start_pos);

                std::vector<std::string> path_segments = SO::SplitString(path_sv, '/', true, true);

                if( path_segments.empty() )
                    throw CSProException("You must specify the path to a PFF.");

                std::vector<std::tuple<std::string, std::string>> pff_properties;

                if( query_string_start_pos != std::string::npos )
                {
                    SO::ForeachSection(std::string_view(path_and_query).substr(query_string_start_pos + 1), '&',
                        [&](const std::string_view attribute_and_value_sv)
                        {
                            const auto [attribute_sv, value_sv] = SO::GetTextOnEitherSideOfCharacter(attribute_and_value_sv, '=');
                            pff_properties.emplace_back(Encoders::FromUrlQueryString(attribute_sv),
                                                        Encoders::FromUrlQueryString(value_sv));
                            return true;
                        });
                }

                const std::string& root_directory = PlatformInterface::GetInstance()->GetCSEntryDirectory();
                std::string pff_file_path = root_directory;

                // a path is used as it is
                if( path_segments.size() > 1 )
                {
                    for( const std::string& path_segment : path_segments )
                    {
                        const std::string decoded_path_segment = Encoders::FromPercentEncoding(path_segment);

                        // the link cannot lead out of the CSEntry directory
                        if( decoded_path_segment == ".." || decoded_path_segment.find_first_of("/\\") != std::string::npos )
                            throw CSProException("No PFF found: %s", std::string(path_sv).c_str());

                        Path::MakeCombine(pff_file_path, decoded_path_segment);
                    }

                    if( !PortableFunctions::FileIsRegular(pff_file_path) )
                        throw CSProException("No PFF found: %s", pff_file_path.c_str());
                }

                // a file name is looked for in the CSEntry directory and then in the directories under it
                else
                {
                    const std::string filename = Encoders::FromPercentEncoding(path_segments.front());

                    if( filename == ".." || filename.find_first_of("/\\") != std::string::npos )
                        throw CSProException("No PFF found with the filename: %s", filename.c_str());

                    Path::MakeCombine(pff_file_path, filename);

                    if( !PortableFunctions::FileIsRegular(pff_file_path) )
                    {
                        DirectoryLister directory_lister(true, true, false, true, false);
                        directory_lister.SetNameFilter(filename);

                        std::vector<std::string> pff_file_paths = directory_lister.GetPaths(root_directory);

                        if( pff_file_paths.empty() )
                            throw CSProException("No PFF found with the filename: %s", filename.c_str());

                        if( pff_file_paths.size() > 1 )
                            throw CSProException("Multiple PFFs found with the filename: %s", filename.c_str());

                        pff_file_path = std::move(pff_file_paths.front());
                    }
                }

                return CreatePffWithProperties(pff_file_path, pff_properties);
            });
    }

    // runs a PFF that is not a data entry application (a batch application or a tool)
    val runNonEntryApplication(const std::string& pff_path)
    {
        return Waitable(
            [&]()
            {
                GetEngine();

                try
                {
                    CNPifFile pff(ToCString(pff_path));

                    if( !pff.LoadPifFile(true) || !PffExecutor::CanExecute(pff.GetAppType()) )
                    {
                        throw CSProException("The PFF %s is not valid or is not a program that can run in a web browser.",
                                             Path::GetFilename(pff_path).c_str());
                    }

                    PffExecutor pff_executor;
                    pff_executor.Execute(pff);

                    if( !pff.GetOnExitFilename().IsEmpty() )
                        PlatformInterface::GetInstance()->GetApplicationInterface()->ExecPff(ToUtf8(pff.GetOnExitFilename()));
                }

                catch( const CSProException& exception )
                {
                    PlatformInterface::GetInstance()->GetApplicationInterface()->ShowModalDialog("Error Running Tool", exception.what(), MB_OK);
                }
            });
    }


    // ----- the Action Invoker, for the pages that the host shows in frames

    val actionInvokerCreateWebView(const val access_token_override)
    {
        return Immediate(
            [&]()
            {
                GetEngine();
                return WasmApplicationInterface::GetInstance().ActionInvokerCreateWebView(SharableString(ToOptionalString(access_token_override)));
            });
    }

    val actionInvokerReleaseWebView(const int web_view_id)
    {
        return Immediate([&]() { WasmActionInvoker::ReleaseWebView(web_view_id); });
    }

    // a call that the page made without waiting: the response is the JSON text that the page's script returns
    val actionInvokerProcessMessage(const int web_view_id, const std::string& message, const bool called_by_old_CSPro_object)
    {
        return Immediate(
            [&]()
            {
                const WasmActionInvoker::Response response = WasmActionInvoker::ProcessMessage(web_view_id, message, false, called_by_old_CSPro_object);

                return response.text.IsSet() ? *response.text : std::string();
            });
    }

    // a call that the page waits for: the host passes the response and the number of the request to the page's script
    val actionInvokerProcessMessageAsync(const int web_view_id, const std::string& message, const bool called_by_old_CSPro_object)
    {
        return Waitable(
            [&]()
            {
                const WasmActionInvoker::Response response = WasmActionInvoker::ProcessMessage(web_view_id, message, true, called_by_old_CSPro_object);

                val result = val::object();
                result.set("requestId", response.request_id.has_value() ? val(*response.request_id) : val::null());
                result.set("response", response.text.IsSet() ? val(*response.text) : val::null());

                return result;
            });
    }

    val oldCSProJavaScriptInterfaceGetAccessToken()
    {
        return Immediate([&]() { return std::string(OldCSProJavaScriptInterface::GetAccessToken()); });
    }

    // runs actions given in the JSON form that CSCode uses and returns their results as JSON
    val runActions(const std::string& actions_json, const bool abort_on_exception)
    {
        return Waitable(
            [&]()
            {
                GetEngine();
                return WasmActionInvoker::RunActions(actions_json, abort_on_exception);
            });
    }


    // ----- notifications from the host

    val cancelProgressDialog()
    {
        return Immediate(
            [&]()
            {
                GetEngine();
                WasmApplicationInterface::GetInstance().OnProgressDialogCancel();
            });
    }

    val mapNotifyClosed(const int map_id)
    {
        return Immediate(
            [&]()
            {
                GetEngine();
                WasmHtmlMapUI* const map = WasmApplicationInterface::GetInstance().GetMap(map_id);

                if( map != nullptr )
                    map->NotifyClosed();
            });
    }

    val mapNotifyWebMessage(const int map_id, const std::string& message_json)
    {
        return Immediate(
            [&]()
            {
                GetEngine();
                WasmHtmlMapUI* const map = WasmApplicationInterface::GetInstance().GetMap(map_id);

                if( map != nullptr )
                    map->NotifyWebMessageReceived(message_json);
            });
    }

#ifdef CSWEB_ENGINE_HAS_GEOLOCATION_WATCH
    // the reading that the page took for a watch started by Geolocation.watchPosition: the host's answer to gps.read as JSON
    val geolocationWatchReading(const int watch_id, const std::string& answer_json)
    {
        return Immediate(
            [&]()
            {
                GetEngine();

                const JsonNode answer = Json::Parse(answer_json);
                ActionInvoker::GeolocationWatcher::GetInstance().ReportReading(watch_id, WasmApplicationInterface::CreateGpsReadingFromHostAnswer(answer));
            });
    }
#endif
}



// --------------------------------------------------------------------------
// the bindings
// --------------------------------------------------------------------------

namespace
{
    // Registers functions with embind and tells the host library (port/js/host-library.js) how the page
    // calls each one. That library wraps every function: it throws the error that a function returns,
    // and it makes the calls that can run application logic one at a time.
    //
    // Now:             the function returns at once.
    // InTurn:          the page gets a Promise. A call that is made while another is in progress waits
    //                  for it, as on the other platforms, where such calls are queued on the engine's thread.
    // InTurnOfWebView: the same, for a message of a page's Action Invoker. It runs at once when it arrives
    //                  during a call that is in progress, because that call is usually waiting for the page
    //                  that sent it (a dialog that logic shows), and the messages of one page run in order.
    class CallRegistrar
    {
    protected:
        enum Kind { KindImmediate, KindExclusive, KindWebView, NumberKinds };

        explicit CallRegistrar(const char* const class_name)
            :   m_className(class_name)
        {
        }

        ~CallRegistrar()
        {
            constexpr const char* KindNames[] = { "immediate", "exclusive", "webview" };

            for( int kind = 0; kind < NumberKinds; ++kind )
            {
                if( !m_names[kind].empty() )
                    csweb_register_calls(m_className, KindNames[kind], m_names[kind].c_str());
            }
        }

        void Add(const Kind kind, const char* const name)
        {
            m_names[kind].append(name).push_back(' ');
        }

    private:
        const char* m_className;
        std::string m_names[NumberKinds];
    };


    template<typename ClassType>
    class ClassBindings : public CallRegistrar
    {
    public:
        explicit ClassBindings(const char* const class_name)
            :   CallRegistrar(class_name),
                m_class(class_name)
        {
            m_class.template constructor<>();
        }

        template<typename Method>
        ClassBindings& Now(const char* const name, const Method method)
        {
            m_class.function(name, method);
            Add(KindImmediate, name);
            return *this;
        }

        template<typename Method>
        ClassBindings& InTurn(const char* const name, const Method method)
        {
            m_class.function(name, method, emscripten::async());
            Add(KindExclusive, name);
            return *this;
        }

    private:
        emscripten::class_<ClassType> m_class;
    };


    class ModuleBindings : public CallRegistrar
    {
    public:
        ModuleBindings()
            :   CallRegistrar("")
        {
        }

        template<typename Function>
        ModuleBindings& Now(const char* const name, const Function function)
        {
            emscripten::function(name, function);
            Add(KindImmediate, name);
            return *this;
        }

        template<typename Function>
        ModuleBindings& InTurn(const char* const name, const Function function)
        {
            emscripten::function(name, function, emscripten::async());
            Add(KindExclusive, name);
            return *this;
        }

        template<typename Function>
        ModuleBindings& InTurnOfWebView(const char* const name, const Function function)
        {
            emscripten::function(name, function, emscripten::async());
            Add(KindWebView, name);
            return *this;
        }
    };
}


EMSCRIPTEN_BINDINGS(csentry)
{
    ModuleBindings()
        .Now("setEnvironment", &setEnvironment)
        .Now("getInformationForAbout", &getInformationForAbout)
        .Now("getSystemSettingString", &getSystemSettingString)
        .Now("getSystemSettingBoolean", &getSystemSettingBoolean)
        .Now("getRuntimeString", &getRuntimeString)
        .Now("useHtmlDialogs", &useHtmlDialogs)
        .Now("getEngineFeatures", &getEngineFeatures)
        .Now("parseDimensionText", &parseDimensionText)
        .Now("createRegularExpressionFromFileSpec", &createRegularExpressionFromFileSpec)
        .Now("getTpkMetadataAsJson", &getTpkMetadataAsJson)

        .Now("getVirtualFile", &getVirtualFile)
        .Now("getVirtualFileContent", &getVirtualFileContent)

        .Now("getPffInfo", &getPffInfo)
        .Now("createPffWithProperties", &createPffWithProperties)
        .Now("createPffFromDeepLink", &createPffFromDeepLink)
        .InTurn("runNonEntryApplication", &runNonEntryApplication)

        .Now("actionInvokerCreateWebView", &actionInvokerCreateWebView)
        .Now("actionInvokerReleaseWebView", &actionInvokerReleaseWebView)
        .Now("actionInvokerProcessMessage", &actionInvokerProcessMessage)
        .InTurnOfWebView("actionInvokerProcessMessageAsync", &actionInvokerProcessMessageAsync)
        .Now("oldCSProJavaScriptInterfaceGetAccessToken", &oldCSProJavaScriptInterfaceGetAccessToken)
        .InTurn("runActions", &runActions)

        .Now("cancelProgressDialog", &cancelProgressDialog)
        .Now("mapNotifyClosed", &mapNotifyClosed)
        .Now("mapNotifyWebMessage", &mapNotifyWebMessage)
#ifdef CSWEB_ENGINE_HAS_GEOLOCATION_WATCH
        .Now("geolocationWatchReading", &geolocationWatchReading)
#endif
        ;

    ClassBindings<CSProEngine>("CSProEngine")
        .InTurn("initApplication", &CSProEngine::initApplication)
        .InTurn("endApplication", &CSProEngine::endApplication)
        .Now("isApplicationOpen", &CSProEngine::isApplicationOpen)
        .Now("getApplicationDescription", &CSProEngine::getApplicationDescription)
        .Now("isSystemControlled", &CSProEngine::isSystemControlled)
        .Now("containsMultipleLanguages", &CSProEngine::containsMultipleLanguages)
        .InTurn("changeLanguage", &CSProEngine::changeLanguage)
        .Now("getAskOpIDFlag", &CSProEngine::getAskOpIDFlag)
        .Now("getOpIDFromPff", &CSProEngine::getOpIDFromPff)
        .Now("setOperatorId", &CSProEngine::setOperatorId)
        .Now("getAddLockFlag", &CSProEngine::getAddLockFlag)
        .Now("getModifyLockFlag", &CSProEngine::getModifyLockFlag)
        .Now("getDeleteLockFlag", &CSProEngine::getDeleteLockFlag)
        .Now("getViewLockFlag", &CSProEngine::getViewLockFlag)
        .Now("getCaseListingLockFlag", &CSProEngine::getCaseListingLockFlag)
        .Now("doNotShowCaseListing", &CSProEngine::doNotShowCaseListing)
        .Now("getShowCaseTreeFlag", &CSProEngine::getShowCaseTreeFlag)
        .Now("getAutoAdvanceOnSelectionFlag", &CSProEngine::getAutoAdvanceOnSelectionFlag)
        .Now("getDisplayCodesAlongsideLabelsFlag", &CSProEngine::getDisplayCodesAlongsideLabelsFlag)
        .Now("hasPersistentFields", &CSProEngine::hasPersistentFields)
        .Now("allowsPartialSave", &CSProEngine::allowsPartialSave)
        .Now("showsRefusalsAutomatically", &CSProEngine::showsRefusalsAutomatically)
        .Now("hasSync", &CSProEngine::hasSync)
        .Now("getStartKeyString", &CSProEngine::getStartKeyString)
        .Now("getStartPffKey", &CSProEngine::getStartPffKey)
        .InTurn("queryPffStartMode", &CSProEngine::queryPffStartMode)
        .InTurn("syncApp", &CSProEngine::syncApp)

        .Now("getStartableLevelIndexes", &CSProEngine::getStartableLevelIndexes)
        .Now("getLevelLabel", &CSProEngine::getLevelLabel)
        .Now("getSequentialCaseIds", &CSProEngine::getSequentialCaseIds)
        .InTurn("start", &CSProEngine::start)
        .InTurn("startAtLevel", &CSProEngine::startAtLevel)
        .InTurn("modifyCase", &CSProEngine::modifyCase)
        .InTurn("insertCase", &CSProEngine::insertCase)
        .InTurn("deleteCase", &CSProEngine::deleteCase)
        .InTurn("viewCase", &CSProEngine::viewCase)
        .InTurn("viewCurrentCase", &CSProEngine::viewCurrentCase)
        .InTurn("onStop", &CSProEngine::onStop)
        .InTurn("runUserTriggeredStop", &CSProEngine::runUserTriggeredStop)
        .Now("getStopCode", &CSProEngine::getStopCode)
        .InTurn("partialSave", &CSProEngine::partialSave)

        .Now("getCurrentPage", &CSProEngine::getCurrentPage)
        .InTurn("processPossibleRequests", &CSProEngine::processPossibleRequests)
        .InTurn("nextField", &CSProEngine::nextField)
        .InTurn("previousField", &CSProEngine::previousField)
        .InTurn("previousPersistentField", &CSProEngine::previousPersistentField)
        .InTurn("endGroup", &CSProEngine::endGroup)
        .InTurn("endLevel", &CSProEngine::endLevel)
        .InTurn("endLevelOcc", &CSProEngine::endLevelOcc)
        .InTurn("advanceToEnd", &CSProEngine::advanceToEnd)
        .InTurn("goToField", &CSProEngine::goToField)
        .InTurn("goToNoteField", &CSProEngine::goToNoteField)
        .InTurn("setFieldValueAndAdvance", &CSProEngine::setFieldValueAndAdvance)
        .InTurn("insertOcc", &CSProEngine::insertOcc)
        .InTurn("insertOccAfter", &CSProEngine::insertOccAfter)
        .InTurn("deleteOcc", &CSProEngine::deleteOcc)
        .Now("setFieldValue", &CSProEngine::setFieldValue)
        .Now("setFieldValueByName", &CSProEngine::setFieldValueByName)
        .Now("setFieldNumericValue", &CSProEngine::setFieldNumericValue)
        .Now("setFieldAlphaValue", &CSProEngine::setFieldAlphaValue)
        .Now("setFieldBlank", &CSProEngine::setFieldBlank)
        .Now("setFieldSelectedIndex", &CSProEngine::setFieldSelectedIndex)
        .Now("setFieldCheckedIndices", &CSProEngine::setFieldCheckedIndices)
        .Now("setFieldNote", &CSProEngine::setFieldNote)
        .InTurn("editFieldNote", &CSProEngine::editFieldNote)
        .InTurn("showRefusals", &CSProEngine::showRefusals)
        .Now("getQuestionText", &CSProEngine::getQuestionText)

        .Now("getFormData", &CSProEngine::getFormData)
        .Now("getCapiDebugInfo", &CSProEngine::getCapiDebugInfo)
        .Now("getCaseTree", &CSProEngine::getCaseTree)
        .Now("updateCaseTree", &CSProEngine::updateCaseTree)
        .Now("getAllNotes", &CSProEngine::getAllNotes)
        .InTurn("editCaseNote", &CSProEngine::editCaseNote)
        .InTurn("reviewNotes", &CSProEngine::reviewNotes)
        .InTurn("deleteNote", &CSProEngine::deleteNote)

        .InTurn("runUserbarFunction", &CSProEngine::runUserbarFunction)
        .Now("getMappingOptions", &CSProEngine::getMappingOptions)
        .Now("getBaseMapSelection", &CSProEngine::getBaseMapSelection)
        .Now("formatCoordinates", &CSProEngine::formatCoordinates)
        .Now("getParadataCachedEvents", &CSProEngine::getParadataCachedEvents)

        .InTurn("invokeLogicFunction", &CSProEngine::invokeLogicFunction)
        .InTurn("evalLogic", &CSProEngine::evalLogic)
        .InTurn("processAction", &CSProEngine::processAction)
        ;

    ClassBindings<DeploymentPackageDownloaderBinding>("DeploymentPackageDownloader")
        .InTurn("connectToServer", &DeploymentPackageDownloaderBinding::connectToServer)
        .InTurn("listPackages", &DeploymentPackageDownloaderBinding::listPackages)
        .InTurn("listUpdatablePackages", &DeploymentPackageDownloaderBinding::listUpdatablePackages)
        .InTurn("installPackage", &DeploymentPackageDownloaderBinding::installPackage)
        .InTurn("updatePackage", &DeploymentPackageDownloaderBinding::updatePackage)
        .InTurn("disconnect", &DeploymentPackageDownloaderBinding::disconnect)
        ;
}
