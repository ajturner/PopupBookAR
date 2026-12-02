using UnityEngine;
using UnityEngine.UI;
using UnityEngine.SceneManagement;

/// <summary>
/// Shared welcome/info panel behaviour for every scene.
/// Field names are kept identical to the original per-scene controllers so
/// existing scene wiring continues to deserialize.
/// </summary>
public abstract class PanelUIController : MonoBehaviour
{
    public const string HomeScene = "ARScene";
    public const string DesignerScene = "CommunityDesigner";
    public const string LensScene = "WorldLens";

    [SerializeField] protected GameObject welcomePanel;
    [SerializeField] protected Button infoPanel;
    [SerializeField] protected Button dismissButton;

    protected virtual void Awake()
    {
        Bind(dismissButton, () => SetPanel(false));
        Bind(infoPanel, () => SetPanel(true));
    }

    protected static void Bind(Button button, UnityEngine.Events.UnityAction action)
    {
        if (button != null) button.onClick.AddListener(action);
    }

    protected static void LoadScene(string sceneName) => SceneManager.LoadScene(sceneName);

    private void SetPanel(bool visible)
    {
        if (welcomePanel != null) welcomePanel.SetActive(visible);
    }
}

/// <summary>Panel controller for a scene that can return to the home menu.</summary>
public abstract class SubSceneUIController : PanelUIController
{
    [SerializeField] protected Button homeButton;

    protected override void Awake()
    {
        base.Awake();
        Bind(homeButton, () => LoadScene(HomeScene));
    }
}
